import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";

let temporary: string;
let core: typeof import("../app/services/core.server");
let db: (typeof import("../app/db.server"))["default"];
const fixed = "fixed_extra_cost_v1";
const day = 86_400_000;
const input = (key: string) => ({
  idempotencyKey: key,
  prompt: "Style the selected products together on the table.",
  style: "minimal",
  inputJson: JSON.stringify({ consent: true, widthCm: 120, products: [] }),
});

before(async () => {
  const work = resolve("work");
  await mkdir(work, { recursive: true });
  temporary = await mkdtemp(join(work, "fixed-usage-db-"));
  const database = join(temporary, "test.sqlite");
  await writeFile(database, "");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  process.env.DEMO_MODE = "false";
  process.env.NODE_ENV = "test";
  process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED = "true";
  const migration = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(migration.status, 0, migration.stdout + migration.stderr);
  core = await import("../app/services/core.server");
  db = (await import("../app/db.server")).default;
});

beforeEach(async () => {
  process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED = "true";
  await db.shop.deleteMany();
  await db.customPlan.deleteMany();
});

after(async () => {
  await db?.$disconnect();
  if (temporary) {
    assert.ok(resolve(temporary).startsWith(resolve("work") + sep));
    await rm(temporary, { recursive: true, force: true });
  }
});

async function fixture(
  succeeded = 100,
  planKey = "starter",
  estimatedCents = 0,
) {
  const start = new Date(Date.now() - day);
  const end = new Date(start.getTime() + 30 * day);
  const shop = await db.shop.create({
    data: {
      domain: "fixed-test.myshopify.com",
      name: "Fixed usage test",
      shopifyShopId: "gid://shopify/Shop/123",
      subscriptionStatus: "active",
      subscriptionSyncedAt: new Date(),
      billingModel: fixed,
      planKey,
      periodStart: start,
      periodEnd: end,
      imageLimit: 2_000,
      budgetCents: 10_000,
      overageEnabled: true,
    },
  });
  const period = await db.usagePeriod.create({
    data: {
      shopId: shop.id,
      start,
      end,
      billingModel: fixed,
      succeeded,
      estimatedCents,
    },
  });
  return { shop, period };
}

async function run(jobId: string) {
  const claim = await core.claimGeneration();
  assert.equal(claim?.id, jobId);
}

test("fixed extras freeze a cent amount and emit one decimal event after success", async () => {
  const { shop, period } = await fixture();
  const job = await core.reserveGeneration(shop.id, input("one-extra"));
  assert.equal(job.billingModel, fixed);
  assert.equal(job.billingPlanKey, "starter");
  assert.equal(job.includedImagesSnapshot, 100);
  assert.equal(job.extraImageCentsSnapshot, 20);
  assert.equal(job.reservedCents, 20);
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    20,
  );
  await run(job.id);
  await Promise.all([
    core.completeGeneration(job.id, "private/result.png"),
    core.completeGeneration(job.id, "private/result.png"),
  ]);
  assert.equal(await db.usageEvent.count(), 1);
  const outbox = await db.billingOutbox.findFirstOrThrow();
  assert.equal(outbox.eventHandle, "extra_image_cost");
  assert.equal(outbox.valueDecimal, "0.20");
  assert.equal(
    outbox.value,
    0,
    "decimal payload cannot fall back to an integer image charge",
  );
  assert.equal(outbox.idempotencyKey, `extra:${job.id}`);
  assert.equal((await db.usageEvent.findFirstOrThrow()).estimatedCents, 20);
  const after = await db.usagePeriod.findUniqueOrThrow({
    where: { id: period.id },
  });
  assert.equal(after.succeeded, 101);
  assert.equal(after.reserved, 0);
  assert.equal(after.estimatedCents, 20);
});

test("out-of-order completions never turn an included reservation into a charge", async () => {
  const { shop, period } = await fixture(99);
  const included = await core.reserveGeneration(shop.id, input("included"));
  const extra = await core.reserveGeneration(shop.id, input("extra"));
  assert.equal(included.reservedCents, 0);
  assert.equal(extra.reservedCents, 20);
  await run(included.id);
  await run(extra.id);
  await core.completeGeneration(extra.id, "extra-finishes-first.png");
  await core.completeGeneration(included.id, "included-finishes-second.png");
  const after = await db.usagePeriod.findUniqueOrThrow({
    where: { id: period.id },
  });
  assert.equal(after.succeeded, 101);
  assert.equal(after.estimatedCents, 0);
  assert.equal(await db.billingOutbox.count(), 0);
  assert.equal(await db.usageEvent.count(), 2);
});

test("a failed included reservation gives the next successful image its included allowance", async () => {
  const { shop, period } = await fixture(99);
  const failed = await core.reserveGeneration(shop.id, input("failed-free"));
  const extra = await core.reserveGeneration(shop.id, input("next-success"));
  await core.failGeneration(failed.id, "Provider rejected image");
  await run(extra.id);
  await core.completeGeneration(extra.id, "successful.png");
  const after = await db.usagePeriod.findUniqueOrThrow({
    where: { id: period.id },
  });
  assert.equal(after.succeeded, 100);
  assert.equal(after.reserved, 0);
  assert.equal(after.estimatedCents, 0);
  assert.equal(await db.billingOutbox.count(), 0);
});

test("same-cycle upgrade preserves previous costs and a queued job's original rate", async () => {
  const { shop, period } = await fixture(110, "starter", 200);
  const old = await core.reserveGeneration(
    shop.id,
    input("starter-reservation"),
  );
  await db.shop.update({ where: { id: shop.id }, data: { planKey: "growth" } });
  const upgraded = await core.reserveGeneration(
    shop.id,
    input("growth-reservation"),
  );
  assert.equal(old.reservedCents, 20);
  assert.equal(upgraded.reservedCents, 0);
  assert.equal(upgraded.includedImagesSnapshot, 400);
  assert.equal(upgraded.extraImageCentsSnapshot, 15);
  await run(old.id);
  await core.completeGeneration(old.id, "starter-rate.png");
  await run(upgraded.id);
  await core.completeGeneration(upgraded.id, "growth-included.png");
  const after = await db.usagePeriod.findUniqueOrThrow({
    where: { id: period.id },
  });
  assert.equal(after.succeeded, 112);
  assert.equal(
    after.estimatedCents,
    220,
    "the 200 historical cents were not repriced/refunded",
  );
  assert.equal(
    (await db.billingOutbox.findFirstOrThrow()).valueDecimal,
    "0.20",
  );
  const dashboard = await core.getMerchantDashboard(shop.id);
  assert.equal(
    dashboard.usage.extraImages,
    1,
    "extra image count comes from charged events, not the new allowance",
  );
});

test("same-cycle downgrade never charges a job reserved within the old allowance", async () => {
  const { shop, period } = await fixture(399, "growth");
  const oldIncluded = await core.reserveGeneration(
    shop.id,
    input("growth-included"),
  );
  await db.shop.update({
    where: { id: shop.id },
    data: { planKey: "starter" },
  });
  const newExtra = await core.reserveGeneration(
    shop.id,
    input("starter-extra"),
  );
  await run(oldIncluded.id);
  await run(newExtra.id);
  await core.completeGeneration(newExtra.id, "new-extra.png");
  await core.completeGeneration(oldIncluded.id, "old-included.png");
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    20,
  );
  assert.equal(
    (
      await db.usageEvent.findUniqueOrThrow({
        where: { jobId: oldIncluded.id },
      })
    ).estimatedCents,
    0,
  );
  assert.equal(await db.billingOutbox.count(), 1);
});

test("an effective free downgrade waives an in-flight paid quote instead of recording an undeliverable fee", async () => {
  const { shop, period } = await fixture(110, "starter", 100);
  const job = await core.reserveGeneration(shop.id, input("paid-to-free"));
  assert.equal(job.reservedCents, 20);
  await run(job.id);
  await db.shop.update({
    where: { id: shop.id },
    data: { planKey: "trial", subscriptionStatus: "trial" },
  });
  assert.equal(
    (await core.completeGeneration(job.id, "waived.png")).status,
    "succeeded",
  );
  assert.equal(
    (await db.usageEvent.findUniqueOrThrow({ where: { jobId: job.id } }))
      .estimatedCents,
    0,
  );
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    100,
  );
  assert.equal(await db.billingOutbox.count(), 0);
});

test("failure releases only its immutable reservation after a plan change", async () => {
  const { shop, period } = await fixture(410, "starter", 100);
  const old = await core.reserveGeneration(shop.id, input("old20"));
  await db.shop.update({ where: { id: shop.id }, data: { planKey: "growth" } });
  const current = await core.reserveGeneration(shop.id, input("new15"));
  assert.equal(current.reservedCents, 15);
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    135,
  );
  await core.failGeneration(old.id, "Known failure");
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    115,
  );
  await core.failGeneration(current.id, "Known failure");
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    100,
  );
  assert.equal(await db.billingOutbox.count(), 0);
});

test("concurrent reservations honor remaining budget and release only the failed amount", async () => {
  const { shop, period } = await fixture();
  await db.shop.update({ where: { id: shop.id }, data: { budgetCents: 40 } });
  const results = await Promise.allSettled(
    Array.from({ length: 5 }, (_, index) =>
      core.reserveGeneration(shop.id, input(`budget-${index}`)),
    ),
  );
  const admitted = results.filter((item) => item.status === "fulfilled");
  assert.equal(admitted.length, 2);
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    40,
  );
  await core.failGeneration(admitted[0].value.id, "Known failure");
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    20,
  );
  await core.reserveGeneration(shop.id, input("replacement"));
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    40,
  );
});

test("a racing budget reduction cannot leave admitted usage above its saved budget", async () => {
  const { shop, period } = await fixture();
  await db.shop.update({ where: { id: shop.id }, data: { budgetCents: 20 } });
  const results = await Promise.allSettled([
    core.reserveGeneration(shop.id, input("race-budget")),
    core.updateControls(shop.id, {
      imageLimit: 2_000,
      budgetCents: 0,
      overageEnabled: true,
      widgetEnabled: false,
    }),
  ]);
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );
  const updated = await db.shop.findUniqueOrThrow({ where: { id: shop.id } });
  const ledger = await db.usagePeriod.findUniqueOrThrow({
    where: { id: period.id },
  });
  assert.ok(ledger.estimatedCents <= updated.budgetCents);
});

test("eight outstanding fixed reservations bound concurrency without breaking idempotency", async () => {
  const { shop, period } = await fixture(0);
  const jobs = [];
  for (let index = 0; index < 7; index++)
    jobs.push(
      await core.reserveGeneration(shop.id, input(`capacity-${index}`)),
    );
  const results = await Promise.allSettled(
    Array.from({ length: 4 }, (_, index) =>
      core.reserveGeneration(shop.id, input(`final-${index}`)),
    ),
  );
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .reserved,
    8,
  );
  assert.equal(
    (await core.reserveGeneration(shop.id, input("capacity-0"))).id,
    jobs[0].id,
  );
  await assert.rejects(
    core.reserveGeneration(shop.id, input("full")),
    (error: unknown) =>
      error instanceof core.AppError &&
      error.code === "GENERATION_BUSY" &&
      error.status === 429,
  );
});

test("old-cycle completion releases its original reservation without changing the new cycle", async () => {
  const { shop, period } = await fixture(100, "starter", 60);
  const job = await core.reserveGeneration(shop.id, input("old-cycle"));
  await run(job.id);
  const start = new Date(Date.now() - 1000);
  const end = new Date(Date.now() + 30 * day);
  await db.shop.update({
    where: { id: shop.id },
    data: { planKey: "growth", periodStart: start, periodEnd: end },
  });
  const next = await db.usagePeriod.create({
    data: { shopId: shop.id, start, end, billingModel: fixed },
  });
  assert.equal(
    (await core.completeGeneration(job.id, "outside-cycle.png")).status,
    "failed",
  );
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    60,
  );
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: next.id } }))
      .estimatedCents,
    0,
  );
  assert.equal(await db.usageEvent.count(), 0);
});

test("an early cycle reset discards an old queued job before the provider is claimed", async () => {
  const { shop, period } = await fixture(100, "starter", 60);
  const job = await core.reserveGeneration(shop.id, input("queued-old-cycle"));
  await db.shop.update({
    where: { id: shop.id },
    data: {
      planKey: "growth",
      periodStart: new Date(Date.now() - 1000),
      periodEnd: new Date(Date.now() + 30 * day),
    },
  });
  assert.equal(await core.claimGeneration(), null);
  const discarded = await db.generationJob.findUniqueOrThrow({
    where: { id: job.id },
  });
  assert.equal(discarded.status, "failed");
  assert.equal(discarded.claimedAt, null);
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    60,
  );
  assert.equal(await db.usageEvent.count(), 0);
  assert.equal(await db.billingOutbox.count(), 0);
});

test("discarding a legacy queued job after a cycle change never reprices its old ledger", async () => {
  const { shop, period } = await fixture(110, "starter", 200);
  await db.shop.update({
    where: { id: shop.id },
    data: { billingModel: "graduated_images" },
  });
  await db.usagePeriod.update({
    where: { id: period.id },
    data: { billingModel: "graduated_images" },
  });
  const job = await core.reserveGeneration(shop.id, input("legacy-old-cycle"));
  assert.equal(job.reservedCents, 20);
  await db.shop.update({
    where: { id: shop.id },
    data: {
      planKey: "growth",
      periodStart: new Date(Date.now() - 1000),
      periodEnd: new Date(Date.now() + 30 * day),
    },
  });
  assert.equal(await core.claimGeneration(), null);
  assert.equal(
    (await db.generationJob.findUniqueOrThrow({ where: { id: job.id } }))
      .status,
    "failed",
  );
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    200,
  );
  assert.equal(await db.billingOutbox.count(), 0);
});

test("fixed accounting stays inactive without its rollout flag, including cached jobs", async () => {
  const { shop, period } = await fixture();
  const running = await core.reserveGeneration(shop.id, input("running"));
  const queued = await core.reserveGeneration(shop.id, input("queued"));
  await run(running.id);
  process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED = "false";
  await assert.rejects(
    core.reserveGeneration(shop.id, input("disabled")),
    (error: unknown) =>
      error instanceof core.AppError &&
      error.code === "SUBSCRIPTION_UNVERIFIED",
  );
  assert.equal(await core.claimGeneration(), null);
  assert.equal(
    (await core.completeGeneration(running.id, "disabled.png")).status,
    "failed",
  );
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    queued.reservedCents,
  );
  assert.equal(await db.billingOutbox.count(), 0);
});

test("legacy usage is never converted into fixed-cost accounting in place", async () => {
  const { shop, period } = await fixture(1);
  await db.usagePeriod.update({
    where: { id: period.id },
    data: { billingModel: "graduated_images" },
  });
  await assert.rejects(
    core.reserveGeneration(shop.id, input("mixed-ledger")),
    (error: unknown) =>
      error instanceof core.AppError &&
      error.code === "BILLING_LEDGER_MISMATCH",
  );
  assert.equal(await db.generationJob.count(), 0);
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .billingModel,
    "graduated_images",
  );
});

test("empty historical period can adopt a verified new model without rewriting any job", async () => {
  const { shop, period } = await fixture(0);
  await db.usagePeriod.update({
    where: { id: period.id },
    data: { billingModel: "graduated_images" },
  });
  const job = await core.reserveGeneration(shop.id, input("empty-adoption"));
  assert.equal(job.billingModel, fixed);
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .billingModel,
    fixed,
  );
});

test("missing frozen terms or a changed period model cannot emit an event", async () => {
  const { shop, period } = await fixture();
  const job = await core.reserveGeneration(shop.id, input("corrupt-terms"));
  await run(job.id);
  await db.generationJob.update({
    where: { id: job.id },
    data: { extraImageCentsSnapshot: null },
  });
  await assert.rejects(
    core.completeGeneration(job.id, "missing.png"),
    (error: unknown) =>
      error instanceof core.AppError &&
      error.code === "BILLING_LEDGER_MISMATCH",
  );
  await db.generationJob.update({
    where: { id: job.id },
    data: { extraImageCentsSnapshot: 20 },
  });
  await db.usagePeriod.update({
    where: { id: period.id },
    data: { billingModel: "graduated_images" },
  });
  await assert.rejects(
    core.completeGeneration(job.id, "mismatch.png"),
    (error: unknown) =>
      error instanceof core.AppError &&
      error.code === "BILLING_LEDGER_MISMATCH",
  );
  assert.equal(await db.usageEvent.count(), 0);
  assert.equal(await db.billingOutbox.count(), 0);
  assert.equal(
    (await db.generationJob.findUniqueOrThrow({ where: { id: job.id } }))
      .status,
    "running",
  );
});

test("complimentary allowances remain free and independent of fixed paid billing", async () => {
  const { shop, period } = await fixture(100, "starter", 20);
  const plan = await db.customPlan.create({
    data: {
      name: "Free test",
      description: "Complimentary review allowance",
      includedImages: 5,
      durationDays: 30,
    },
  });
  const startsAt = new Date(Date.now() - 10_000);
  await db.customPlanAssignment.create({
    data: {
      shopId: shop.id,
      planId: plan.id,
      name: plan.name,
      includedImages: 5,
      durationDays: 30,
      startsAt,
      endsAt: new Date(Date.now() + day),
      reason: "Free allowance test",
      actor: "operator",
      requestKey: "fixed-complimentary-test",
    },
  });
  process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED = "false";
  const job = await core.reserveGeneration(shop.id, input("complimentary"));
  assert.equal(job.billingModel, "graduated_images");
  assert.equal(job.reservedCents, 0);
  assert.ok(job.customPlanAssignmentId);
  await run(job.id);
  await core.completeGeneration(job.id, "complimentary.png");
  assert.equal(await db.billingOutbox.count(), 0);
  assert.equal((await db.usageEvent.findFirstOrThrow()).estimatedCents, 0);
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }))
      .estimatedCents,
    20,
  );
});
