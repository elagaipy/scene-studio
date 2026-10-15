import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";

let temporary: string;
let core: typeof import("../app/services/core.server");
let worker: typeof import("../app/services/worker.server");
let db: (typeof import("../app/db.server"))["default"];
const day = 86_400_000;

before(async () => {
  const work = resolve("work");
  await mkdir(work, { recursive: true });
  temporary = await mkdtemp(join(work, "custom-plan-usage-db-"));
  const database = join(temporary, "test.sqlite");
  await writeFile(database, "");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  process.env.PRIVATE_STORAGE_PATH = join(temporary, "private");
  process.env.DEMO_MODE = "false";
  process.env.NODE_ENV = "test";
  process.env.SHOPIFY_PRICING_ENABLED = "false";
  process.env.SHOPIFY_PARTNER_ORG_ID = "123";
  process.env.SHOPIFY_PARTNER_APP_ID = "gid://shopify/App/456";
  process.env.SHOPIFY_PARTNER_ACCESS_TOKEN = "isolated-test-token";
  process.env.OPENAI_API_KEY = "isolated-test-key";
  const result = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  core = await import("../app/services/core.server");
  worker = await import("../app/services/worker.server");
  db = (await import("../app/db.server")).default;
});

beforeEach(async () => {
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

const input = (key: string) => ({
  idempotencyKey: key,
  prompt: "Style the table with the selected plates.",
  style: "minimal",
  inputJson: JSON.stringify({ kind: "merchant", products: [] }),
});

async function fixture(includedImages = 3, imageLimit = 20) {
  const shop = await db.shop.create({
    data: {
      domain: `${randomUUID()}.myshopify.com`,
      name: "Custom access test store",
      shopifyShopId: "gid://shopify/Shop/789",
      status: "active",
      planKey: "starter",
      subscriptionStatus: "cancelled",
      subscriptionSyncedAt: null,
      periodStart: new Date(Date.now() - 10 * day),
      periodEnd: new Date(Date.now() - day),
      imageLimit,
      overageEnabled: true,
      budgetCents: 5000,
    },
  });
  const plan = await db.customPlan.create({
    data: {
      name: "Partner preview",
      description: "Complimentary testing allowance",
      includedImages,
      durationDays: 30,
    },
  });
  const assignment = await db.customPlanAssignment.create({
    data: {
      shopId: shop.id,
      planId: plan.id,
      name: plan.name,
      includedImages,
      durationDays: 30,
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + day),
      reason: "An operator-approved complimentary test allowance",
      actor: "operator",
      requestKey: randomUUID(),
    },
  });
  return { shop, plan, assignment };
}

test("complimentary images use a separate zero-cost ledger while preserving the Shopify subscription", async () => {
  const { shop, assignment } = await fixture();
  const originalPeriod = await db.usagePeriod.create({
    data: {
      shopId: shop.id,
      start: shop.periodStart,
      end: shop.periodEnd,
      succeeded: 125,
      estimatedCents: 500,
    },
  });
  const job = await core.reserveGeneration(shop.id, input("first"));
  assert.equal(job.customPlanAssignmentId, assignment.id);
  assert.equal(job.reservedCents, 0);
  assert.notEqual(job.periodId, originalPeriod.id);
  assert.equal((await core.claimGeneration())?.id, job.id);
  await core.completeGeneration(job.id, `${randomUUID()}.png`);
  await core.completeGeneration(job.id, `${randomUUID()}.png`);
  const period = await db.usagePeriod.findUniqueOrThrow({
    where: { id: job.periodId },
  });
  assert.equal(period.entitlementSource, "complimentary");
  assert.equal(period.succeeded, 1);
  assert.equal(period.reserved, 0);
  assert.equal(period.estimatedCents, 0);
  assert.equal(
    await db.usageEvent.count({ where: { jobId: job.id, estimatedCents: 0 } }),
    1,
  );
  assert.equal(await db.billingOutbox.count(), 0);
  assert.deepEqual(
    await db.usagePeriod.findUniqueOrThrow({
      where: { id: originalPeriod.id },
    }),
    originalPeriod,
  );
  const current = await db.shop.findUniqueOrThrow({ where: { id: shop.id } });
  for (const key of [
    "planKey",
    "subscriptionStatus",
    "subscriptionSyncedAt",
    "periodStart",
    "periodEnd",
    "imageLimit",
    "overageEnabled",
    "budgetCents",
  ] as const)
    assert.deepEqual(current[key], shop[key], key);
});

test("complimentary reservations enforce their hard allowance, merchant cap and request idempotency concurrently", async () => {
  const { shop } = await fixture(2);
  const same = await Promise.all(
    Array.from({ length: 5 }, () =>
      core.reserveGeneration(shop.id, input("same")),
    ),
  );
  assert.equal(new Set(same.map((job) => job.id)).size, 1);
  const attempts = await Promise.allSettled(
    Array.from({ length: 5 }, (_, index) =>
      core.reserveGeneration(shop.id, input(`other-${index}`)),
    ),
  );
  assert.equal(
    attempts.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    (await db.usagePeriod.findFirstOrThrow({ where: { shopId: shop.id } }))
      .reserved,
    2,
  );
  await assert.rejects(
    core.reserveGeneration(shop.id, {
      ...input("same"),
      prompt: "Another prompt",
    }),
    (error: unknown) =>
      error instanceof core.AppError && error.code === "IDEMPOTENCY_CONFLICT",
  );
  const capped = await fixture(50, 1);
  await core.reserveGeneration(capped.shop.id, input("one"));
  await assert.rejects(
    core.reserveGeneration(capped.shop.id, input("two")),
    (error: unknown) =>
      error instanceof core.AppError && error.code === "IMAGE_LIMIT",
  );
});

test("failures release custom reservations at zero cost while uncertain outcomes retain capacity", async () => {
  const { shop } = await fixture(2);
  const failed = await core.reserveGeneration(shop.id, input("failed"));
  const uncertain = await core.reserveGeneration(shop.id, input("uncertain"));
  await core.failGeneration(failed.id, "Provider rejected the image");
  await core.failGeneration(failed.id, "Duplicate failure");
  await core.failGeneration(uncertain.id, "Provider outcome unknown", true);
  const period = await db.usagePeriod.findUniqueOrThrow({
    where: { id: failed.periodId },
  });
  assert.equal(period.reserved, 1);
  assert.equal(period.succeeded, 0);
  assert.equal(period.estimatedCents, 0);
  assert.equal(
    (await db.generationJob.findUniqueOrThrow({ where: { id: uncertain.id } }))
      .status,
    "uncertain",
  );
  assert.equal(await db.billingOutbox.count(), 0);
  assert.equal(await db.usageEvent.count(), 0);
});

test("expired or revoked assignments cannot claim or complete images and queued cleanup releases capacity", async () => {
  const { shop, assignment } = await fixture();
  const running = await core.reserveGeneration(shop.id, input("running"));
  assert.equal((await core.claimGeneration())?.id, running.id);
  const queued = await core.reserveGeneration(shop.id, input("queued"));
  await db.customPlanAssignment.update({
    where: { id: assignment.id },
    data: { endsAt: new Date(Date.now() - 1) },
  });
  assert.equal(await core.claimGeneration(), null);
  assert.equal(
    (await core.completeGeneration(running.id, `${randomUUID()}.png`)).status,
    "failed",
  );
  await assert.rejects(core.reserveGeneration(shop.id, input("expired")));
  await worker.cleanupExpired();
  assert.equal(
    (await db.generationJob.findUniqueOrThrow({ where: { id: queued.id } }))
      .status,
    "failed",
  );
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: queued.periodId } }))
      .reserved,
    0,
  );
  assert.equal(await db.usageEvent.count(), 0);
  assert.equal(await db.billingOutbox.count(), 0);
});

test("complimentary access cannot bypass installation, pause or uninstall", async () => {
  const { shop } = await fixture();
  await db.shop.update({
    where: { id: shop.id },
    data: { shopifyShopId: null },
  });
  await assert.rejects(
    core.reserveGeneration(shop.id, input("unverified-shop")),
  );
  await db.shop.update({
    where: { id: shop.id },
    data: { shopifyShopId: "gid://shopify/Shop/789" },
  });
  const queued = await core.reserveGeneration(shop.id, input("queued"));
  await core.setShopStatus(shop.id, "paused", "operator");
  assert.equal(
    (await db.generationJob.findUniqueOrThrow({ where: { id: queued.id } }))
      .status,
    "failed",
  );
  assert.equal(await core.claimGeneration(), null);
  await assert.rejects(core.reserveGeneration(shop.id, input("paused")));
  await core.setShopStatus(shop.id, "active", "operator");
  const running = await core.reserveGeneration(shop.id, input("running"));
  await core.claimGeneration();
  await core.setShopStatus(shop.id, "uninstalled", "operator");
  const revoked = await db.customPlanAssignment.findFirstOrThrow({
    where: { shopId: shop.id },
  });
  assert.equal(revoked.status, "revoked");
  assert.ok(revoked.revokedAt);
  assert.equal(
    await db.auditLog.count({
      where: { shopId: shop.id, action: "custom_plan.uninstalled" },
    }),
    1,
  );
  assert.equal(
    (await core.completeGeneration(running.id, `${randomUUID()}.png`)).status,
    "uncertain",
  );
  assert.equal(await db.usageEvent.count(), 0);
  assert.equal(await db.billingOutbox.count(), 0);
});

test("assignment replacements reuse the window ledger and show the effective plan without rewriting Shopify fields", async () => {
  const { shop, assignment } = await fixture(3, 2);
  const first = await core.reserveGeneration(shop.id, input("first"));
  await core.claimGeneration();
  await core.completeGeneration(first.id, `${randomUUID()}.png`);
  await db.customPlanAssignment.update({
    where: { id: assignment.id },
    data: { status: "replaced" },
  });
  const replacement = await db.customPlanAssignment.create({
    data: {
      shopId: shop.id,
      planId: assignment.planId,
      name: "Updated complimentary allowance",
      includedImages: 5,
      durationDays: 30,
      startsAt: assignment.startsAt,
      endsAt: assignment.endsAt,
      reason: "Replace within the existing grant window",
      actor: "operator",
      requestKey: randomUUID(),
    },
  });
  const second = await core.reserveGeneration(shop.id, input("second"));
  assert.equal(second.periodId, first.periodId);
  assert.equal(second.customPlanAssignmentId, replacement.id);
  const dashboard = await core.getMerchantDashboard(shop.id);
  assert.equal(dashboard.access.source, "complimentary");
  assert.equal(dashboard.access.assignment?.id, replacement.id);
  assert.equal(dashboard.plan.name, replacement.name);
  assert.equal(dashboard.plan.includedImages, 5);
  assert.equal(dashboard.plan.monthlyCents, 0);
  assert.equal(dashboard.usage.generated, 1);
  assert.equal(dashboard.usage.reserved, 1);
  assert.equal(dashboard.usage.remaining, 0);
  assert.equal(dashboard.shop.planKey, "starter");
  const operatorShop = (await core.getOperatorDashboard()).shops.find(
    (row) => row.id === shop.id,
  )!;
  assert.equal(operatorShop.activeCustomPlanAssignment?.id, replacement.id);
  assert.equal(operatorShop.currentPeriod?.id, first.periodId);
  assert.equal(operatorShop.totalGenerated, 1);
});

test("worker skips Shopify refresh for complimentary-only queues and still refreshes standard queues", async () => {
  const { shop } = await fixture();
  await core.reserveGeneration(shop.id, input("complimentary"));
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("No external network allowed in this test");
  };
  try {
    await worker.refreshQueuedEntitlements();
    assert.equal(calls, 0);
    const standard = await db.shop.create({
      data: {
        domain: "standard-refresh.myshopify.com",
        name: "Standard queue",
        shopifyShopId: "gid://shopify/Shop/790",
        status: "active",
        subscriptionStatus: "active",
        planKey: "starter",
        subscriptionSyncedAt: new Date(),
        periodStart: new Date(Date.now() - day),
        periodEnd: new Date(Date.now() + day),
        imageLimit: 10,
      },
    });
    await core.reserveGeneration(standard.id, input("standard"));
    await db.shop.update({
      where: { id: standard.id },
      data: { subscriptionSyncedAt: null },
    });
    await worker.refreshQueuedEntitlements();
    assert.equal(calls, 1);
    assert.equal(
      (await db.shop.findUniqueOrThrow({ where: { id: shop.id } }))
        .subscriptionStatus,
      "cancelled",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("losing assignment provenance never converts a complimentary job into paid usage", async () => {
  const { shop, assignment } = await fixture();
  await db.shop.update({
    where: { id: shop.id },
    data: { subscriptionStatus: "active", subscriptionSyncedAt: new Date() },
  });
  const running = await core.reserveGeneration(shop.id, input("running"));
  await core.claimGeneration();
  await db.customPlanAssignment.delete({ where: { id: assignment.id } });
  assert.equal(
    (await core.completeGeneration(running.id, `${randomUUID()}.png`)).status,
    "failed",
  );
  const period = await db.usagePeriod.findUniqueOrThrow({
    where: { id: running.periodId },
  });
  assert.equal(period.reserved, 0);
  assert.equal(period.estimatedCents, 0);
  assert.equal(await db.billingOutbox.count(), 0);
  assert.equal(await db.usageEvent.count(), 0);
});

test("privacy purge removes custom assignments and usage without removing reusable templates or another shop", async () => {
  const first = await fixture();
  const second = await fixture();
  await core.reserveGeneration(first.shop.id, input("private"));
  await core.reserveGeneration(second.shop.id, input("retained"));
  await core.purgeShop(first.shop.domain);
  assert.equal(
    await db.customPlanAssignment.count({ where: { shopId: first.shop.id } }),
    0,
  );
  assert.equal(
    await db.usagePeriod.count({ where: { shopId: first.shop.id } }),
    0,
  );
  assert.equal(
    await db.generationJob.count({ where: { shopId: first.shop.id } }),
    0,
  );
  assert.equal(await db.customPlan.count(), 2);
  assert.equal(
    await db.generationJob.count({ where: { shopId: second.shop.id } }),
    1,
  );
});
