import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";

let temporary: string;
let core: typeof import("../app/services/core.server");
let db: (typeof import("../app/db.server"))["default"];

before(async () => {
  const work = resolve("work");
  await mkdir(work, { recursive: true });
  temporary = await mkdtemp(join(work, "core-db-"));
  const database = join(temporary, "test.sqlite");
  await writeFile(database, "");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  process.env.DEMO_MODE = "true";
  process.env.NODE_ENV = "test";
  const result = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  core = await import("../app/services/core.server");
  db = (await import("../app/db.server")).default;
});
beforeEach(async () => {
  await db.shop.deleteMany();
});
after(async () => {
  await db?.$disconnect();
  if (temporary) {
    assert.ok(
      resolve(temporary).startsWith(resolve("work") + sep),
      "Temporary database must remain inside work/",
    );
    await rm(temporary, { recursive: true, force: true });
  }
});

const input = (key: string) => ({
  idempotencyKey: key,
  prompt: "Style a table with the selected plates.",
  style: "minimal",
  inputJson: JSON.stringify({ consent: true, widthCm: 120, products: [] }),
});
async function shop(limit = 10) {
  const record = await core.ensureShop("demo.myshopify.com", "One store");
  return db.shop.update({
    where: { id: record.id },
    data: { imageLimit: limit },
  });
}

test("concurrent reservations honor a hard quota and same-key retries reserve once", async () => {
  const tenant = await shop(2);
  const repeated = await Promise.all(
    Array.from({ length: 5 }, () =>
      core.reserveGeneration(tenant.id, input("same")),
    ),
  );
  assert.equal(new Set(repeated.map((job) => job.id)).size, 1);
  const results = await Promise.allSettled(
    Array.from({ length: 6 }, (_, index) =>
      core.reserveGeneration(tenant.id, input(`next-${index}`)),
    ),
  );
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    await db.generationJob.count({ where: { shopId: tenant.id } }),
    2,
  );
  const period = await db.usagePeriod.findFirstOrThrow({
    where: { shopId: tenant.id },
  });
  assert.equal(period.reserved, 2);
  await assert.rejects(
    core.reserveGeneration(tenant.id, {
      ...input("same"),
      prompt: "A completely different request",
    }),
    (error: unknown) =>
      error instanceof core.AppError && error.code === "IDEMPOTENCY_CONFLICT",
  );
});

test("success is recorded once after persistence and failures never emit usage", async () => {
  const tenant = await shop();
  await db.shop.update({
    where: { id: tenant.id },
    data: { planKey: "starter", subscriptionStatus: "active" },
  });
  const first = await core.reserveGeneration(tenant.id, input("success"));
  const second = await core.reserveGeneration(tenant.id, input("failure"));
  const claimed = await core.claimGeneration();
  assert.equal(claimed?.id, first.id);
  await Promise.all([
    core.completeGeneration(first.id, "private/image-1.png"),
    core.completeGeneration(first.id, "private/image-1.png"),
  ]);
  await Promise.all([
    core.failGeneration(second.id, "Provider rejected input"),
    core.failGeneration(second.id, "Provider rejected input"),
  ]);
  assert.equal(await db.usageEvent.count(), 1);
  assert.equal(await db.billingOutbox.count(), 1);
  const event = await db.billingOutbox.findFirstOrThrow();
  assert.equal(event.status, "pending");
  assert.equal(event.value, 1);
  const period = await db.usagePeriod.findFirstOrThrow();
  assert.equal(period.succeeded, 1);
  assert.equal(period.reserved, 0);
});

test("unknown provider completion retains capacity and cannot be blindly retried", async () => {
  const tenant = await shop(1);
  const job = await core.reserveGeneration(tenant.id, input("uncertain"));
  await core.claimGeneration();
  await core.failGeneration(
    job.id,
    "Timed out after the request was sent",
    true,
  );
  assert.equal((await db.usagePeriod.findFirstOrThrow()).reserved, 1);
  assert.equal(await core.claimGeneration(), null);
  assert.equal(await db.usageEvent.count(), 0);
  await assert.rejects(
    core.reserveGeneration(tenant.id, input("another")),
    (error: unknown) =>
      error instanceof core.AppError && error.code === "IMAGE_LIMIT",
  );
  assert.equal(
    (await core.reserveGeneration(tenant.id, input("uncertain"))).status,
    "uncertain",
  );
  await core.failGeneration(
    job.id,
    "Operator confirmed no output was generated",
  );
  assert.equal((await db.usagePeriod.findFirstOrThrow()).reserved, 0);
});

test("budget includes reserved extras and a failed reservation releases budget", async () => {
  const tenant = await shop(200);
  await db.shop.update({
    where: { id: tenant.id },
    data: {
      planKey: "starter",
      budgetCents: 40,
      overageEnabled: true,
      subscriptionStatus: "active",
    },
  });
  await db.usagePeriod.create({
    data: {
      shopId: tenant.id,
      start: tenant.periodStart,
      end: tenant.periodEnd,
      succeeded: 100,
    },
  });
  const jobs = await Promise.all([
    core.reserveGeneration(tenant.id, input("extra1")),
    core.reserveGeneration(tenant.id, input("extra2")),
  ]);
  await assert.rejects(
    core.reserveGeneration(tenant.id, input("extra3")),
    (error: unknown) =>
      error instanceof core.AppError && error.code === "BUDGET_LIMIT",
  );
  assert.equal((await db.usagePeriod.findFirstOrThrow()).estimatedCents, 40);
  await core.failGeneration(jobs[0].id, "Known failure");
  assert.equal((await db.usagePeriod.findFirstOrThrow()).estimatedCents, 20);
  await core.reserveGeneration(tenant.id, input("replacement"));
  assert.equal((await db.usagePeriod.findFirstOrThrow()).estimatedCents, 40);
});

test("ticket lookups and mutations remain scoped to the authenticated tenant", async () => {
  const owner = await shop();
  const other = await core.ensureShop("demo-second.myshopify.com");
  const ticket = await core.createTicket(
    owner.id,
    "Product preview issue",
    "The selected plate was not in the preview.",
  );
  await assert.rejects(
    core.getTicket(other.id, ticket.id),
    (error: unknown) => error instanceof core.AppError && error.status === 404,
  );
  await assert.rejects(
    core.replyTicket(other.id, ticket.id, "Another tenant", "merchant"),
  );
  await assert.rejects(core.setTicketStatus(other.id, ticket.id, "resolved"));
  await assert.rejects(
    core.replyTicket(owner.id, ticket.id, "Spoofed operator", "operator"),
  );
  await core.replyTicket(
    null,
    ticket.id,
    "We are looking into it.",
    "operator",
  );
  const read = await core.getTicket(owner.id, ticket.id);
  assert.equal(read.status, "waiting");
  assert.equal(read.messages.length, 2);
  assert.equal((await core.getMerchantDashboard(other.id)).tickets.length, 0);
});

test("pause and uninstall cannot resurrect in-flight jobs or emit charges", async () => {
  const tenant = await shop();
  const running = await core.reserveGeneration(tenant.id, input("running"));
  await core.claimGeneration();
  const queued = await core.reserveGeneration(tenant.id, input("queued"));
  await core.setShopStatus(tenant.id, "uninstalled", "webhook");
  assert.equal(
    (await core.completeGeneration(running.id, "discarded.png")).status,
    "uncertain",
  );
  assert.equal(
    (await db.generationJob.findUniqueOrThrow({ where: { id: queued.id } }))
      .status,
    "failed",
  );
  assert.equal(await db.usageEvent.count(), 0);
  assert.equal(await db.billingOutbox.count(), 0);
  await assert.rejects(core.setShopStatus(tenant.id, "active", "operator"));
});

test("a completed image outside its reserved billing cycle is discarded without usage", async () => {
  const tenant = await shop();
  const job = await core.reserveGeneration(tenant.id, input("expired"));
  await core.claimGeneration();
  await db.usagePeriod.update({
    where: { id: job.periodId },
    data: { end: new Date(Date.now() - 1_000) },
  });
  const finished = await core.completeGeneration(job.id, "expired-output.png");
  assert.equal(finished.status, "failed");
  assert.equal(await db.usageEvent.count(), 0);
  assert.equal((await db.usagePeriod.findFirstOrThrow()).reserved, 0);
});

test("live generation and workers fail closed without recent authoritative entitlement", async () => {
  const tenant = await shop();
  process.env.DEMO_MODE = "false";
  try {
    await assert.rejects(
      core.reserveGeneration(tenant.id, input("unverified")),
      (error: unknown) =>
        error instanceof core.AppError &&
        error.code === "SUBSCRIPTION_UNVERIFIED",
    );
    await db.shop.update({
      where: { id: tenant.id },
      data: {
        shopifyShopId: "gid://shopify/Shop/1",
        subscriptionStatus: "trial",
        subscriptionSyncedAt: new Date(),
      },
    });
    const job = await core.reserveGeneration(tenant.id, input("verified"));
    await db.shop.update({
      where: { id: tenant.id },
      data: { subscriptionSyncedAt: new Date(Date.now() - 301_000) },
    });
    assert.equal(await core.claimGeneration(), null);
    await db.shop.update({
      where: { id: tenant.id },
      data: { subscriptionSyncedAt: new Date() },
    });
    assert.equal((await core.claimGeneration())?.id, job.id);
    await db.shop.update({
      where: { id: tenant.id },
      data: { subscriptionStatus: "cancelled" },
    });
    assert.equal(
      (await core.completeGeneration(job.id, "cancelled-output.png")).status,
      "failed",
    );
    assert.equal(await db.usageEvent.count(), 0);
  } finally {
    process.env.DEMO_MODE = "true";
  }
});

test("privacy purge cascades tenant rows while preserving another store", async () => {
  const owner = await shop();
  const other = await core.ensureShop("demo-second.myshopify.com");
  await core.createTicket(
    owner.id,
    "Erase my data",
    "Please erase all uploaded styling data.",
  );
  await core.reserveGeneration(owner.id, input("purge"));
  await db.session.create({
    data: {
      id: "offline_one",
      shop: owner.domain,
      state: "test",
      accessToken: "fixture-never-valid",
    },
  });
  await core.purgeShop(owner.domain);
  assert.equal(await db.shop.findUnique({ where: { id: owner.id } }), null);
  assert.ok(await db.shop.findUnique({ where: { id: other.id } }));
  assert.equal(await db.ticket.count(), 0);
  assert.equal(await db.generationJob.count(), 0);
  assert.equal(await db.session.count({ where: { shop: owner.domain } }), 0);
});

test("completion cannot count a preview that expired after the provider returned", async () => {
  const tenant = await shop();
  const job = await core.reserveGeneration(tenant.id, { ...input("delivery-expired"), expiresAt: new Date(Date.now() + 60_000) });
  await core.claimGeneration();
  await db.generationJob.update({ where: { id: job.id }, data: { expiresAt: new Date(Date.now() - 1) } });
  const completed = await core.completeGeneration(job.id, "persisted-but-expired.png");
  assert.equal(completed.status, "failed"); assert.equal(completed.outputKey, null);
  assert.equal(await db.usageEvent.count(), 0); assert.equal(await db.billingOutbox.count(), 0);
  assert.equal((await db.usagePeriod.findUniqueOrThrow({ where: { id: job.periodId } })).reserved, 0);
});

