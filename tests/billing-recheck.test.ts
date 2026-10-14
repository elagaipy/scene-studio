import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";

let temporary: string;
let billing: typeof import("../app/services/billing.server");
let core: typeof import("../app/services/core.server");
let db: (typeof import("../app/db.server"))["default"];
const day = 86_400_000;
const start = new Date(Date.now() - 2 * day);
const end = new Date(start.getTime() + 30 * day);

before(async () => {
  const work = resolve("work");
  await mkdir(work, { recursive: true });
  temporary = await mkdtemp(join(work, "billing-recheck-db-"));
  const database = join(temporary, "test.sqlite");
  await writeFile(database, "");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  process.env.DEMO_MODE = "false";
  process.env.NODE_ENV = "test";
  process.env.SHOPIFY_PARTNER_ORG_ID = "123";
  process.env.SHOPIFY_PARTNER_ACCESS_TOKEN = "test-token";
  process.env.SHOPIFY_PARTNER_APP_ID = "gid://shopify/App/456";
  delete process.env.SHOPIFY_NO_CHARGE_TESTING;
  for (const key of ["TRIAL", "STARTER", "GROWTH", "SCALE"]) {
    delete process.env[`SHOPIFY_PLAN_${key}_HANDLE`];
  }
  const result = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  billing = await import("../app/services/billing.server");
  core = await import("../app/services/core.server");
  db = (await import("../app/db.server")).default;
});

beforeEach(async () => {
  process.env.DEMO_MODE = "false";
  await db.shop.deleteMany();
});
after(async () => {
  await db?.$disconnect();
  if (temporary) {
    assert.ok(resolve(temporary).startsWith(resolve("work") + sep));
    await rm(temporary, { recursive: true, force: true });
  }
});

function subscription(
  plan = "growth",
  cycle = { startTime: start.toISOString(), endTime: end.toISOString() },
) {
  const growth = plan === "growth";
  return {
    billingPeriod: "EVERY_30_DAYS",
    cancelAtEndOfCycle: false,
    trialEndsAt: null,
    currentBillingCycle: cycle,
    items: [
      {
        handle: plan,
        price: {
          __typename: "FlatRatePrice",
          active: true,
          currency: "USD",
          amount: growth ? "49.00" : "19.00",
        },
      },
      {
        handle: "image_generated",
        price: {
          __typename: "TieredPrice",
          active: true,
          currency: "USD",
          tiersMode: "GRADUATED",
          tiers: [
            { upTo: growth ? 400 : 100, amount: "0.0", amountPerUnit: "0.0" },
            {
              upTo: null,
              amount: "0.0",
              amountPerUnit: growth ? "0.15" : "0.20",
            },
          ],
        },
        usage: {
          quantity: "1.0",
          cost: { amount: "0.0", currencyCode: "USD" },
        },
      },
    ],
  };
}
function partnerReturning(activeSubscription: unknown): typeof fetch {
  return (async (url) => {
    assert.equal(
      String(url),
      "https://partners.shopify.com/123/api/2026-07/graphql.json",
    );
    return new Response(JSON.stringify({ data: { activeSubscription } }));
  }) as typeof fetch;
}
async function shop(withUsage = true, domain = "demo.myshopify.com") {
  const tenant = await db.shop.create({
    data: {
      domain,
      name: "Billing test store",
      shopifyShopId: "gid://shopify/Shop/789",
      planKey: "starter",
      status: "active",
      subscriptionStatus: "reconciliation_required",
      subscriptionSyncedAt: new Date(),
      periodStart: start,
      periodEnd: end,
      imageLimit: 100,
      budgetCents: 200,
      widgetEnabled: false,
    },
  });
  const period = await db.usagePeriod.create({
    data: {
      shopId: tenant.id,
      start,
      end,
      succeeded: withUsage ? 1 : 0,
      reserved: withUsage ? 1 : 0,
    },
  });
  if (withUsage) {
    const completed = await db.generationJob.create({
      data: {
        shopId: tenant.id,
        periodId: period.id,
        idempotencyKey: "completed",
        status: "succeeded",
        prompt: "Test image",
        style: "quiet",
        inputJson: "{}",
        outputKey: "test-output",
      },
    });
    await db.generationJob.create({
      data: {
        shopId: tenant.id,
        periodId: period.id,
        idempotencyKey: "reserved",
        status: "queued",
        prompt: "Test image",
        style: "quiet",
        inputJson: "{}",
      },
    });
    const usage = await db.usageEvent.create({
      data: { shopId: tenant.id, jobId: completed.id, periodId: period.id },
    });
    await db.billingOutbox.create({
      data: {
        shopId: tenant.id,
        usageEventId: usage.id,
        idempotencyKey: `image:${completed.id}`,
        status: "accepted",
        acceptedAt: new Date(),
      },
    });
  }
  return tenant;
}
async function ledger(shopId: string) {
  const [periods, jobs, events, outbox] = await Promise.all([
    db.usagePeriod.findMany({ where: { shopId }, orderBy: { id: "asc" } }),
    db.generationJob.findMany({ where: { shopId }, orderBy: { id: "asc" } }),
    db.usageEvent.findMany({ where: { shopId }, orderBy: { id: "asc" } }),
    db.billingOutbox.findMany({ where: { shopId }, orderBy: { id: "asc" } }),
  ]);
  return { periods, jobs, events, outbox };
}

test("operator re-check audits a same-cycle hold without rewriting counted or reserved usage", async () => {
  const tenant = await shop(),
    before = await ledger(tenant.id);
  const result = await billing.recheckSubscriptionForOperator(
    tenant.id,
    "owner",
    "Review merchant plan-change ticket",
    { fetcher: partnerReturning(subscription()) },
  );
  assert.equal(result.outcome, "held");
  assert.equal(result.shop.planKey, "starter");
  assert.equal(result.shop.subscriptionStatus, "reconciliation_required");
  assert.deepEqual(await ledger(tenant.id), before);
  const audit = await db.auditLog.findUniqueOrThrow({
    where: { id: result.auditId },
  });
  assert.equal(audit.actor, "owner");
  assert.equal(audit.action, "billing.operator_recheck");
  assert.equal(JSON.parse(audit.details).outcome, "held");
  assert.equal(JSON.parse(audit.details).financialAdjustment, "none");
});

test("a verified new cycle adopts the plan while retaining the entire previous ledger", async () => {
  const tenant = await shop(),
    before = await ledger(tenant.id);
  const nextStart = new Date(Date.now() - 60_000),
    nextEnd = new Date(nextStart.getTime() + 30 * day);
  const result = await billing.recheckSubscriptionForOperator(
    tenant.id,
    "owner",
    "Verify the new Shopify billing cycle",
    {
      fetcher: partnerReturning(
        subscription("growth", {
          startTime: nextStart.toISOString(),
          endTime: nextEnd.toISOString(),
        }),
      ),
    },
  );
  assert.equal(result.outcome, "verified");
  assert.equal(result.shop.planKey, "growth");
  assert.equal(result.shop.subscriptionStatus, "active");
  assert.equal(result.shop.widgetEnabled, false);
  assert.deepEqual(await ledger(tenant.id), before);
  assert.equal(await db.auditLog.count({ where: { id: result.auditId } }), 1);
});

test("an enabled widget survives a billing hold while generation stays blocked until verified recovery", async () => {
  const tenant = await shop();
  await db.shop.update({
    where: { id: tenant.id },
    data: { subscriptionStatus: "active", widgetEnabled: true },
  });
  const held = await billing.recheckSubscriptionForOperator(
    tenant.id,
    "owner",
    "Verify a same-cycle plan change without changing storefront preferences",
    { fetcher: partnerReturning(subscription("growth")) },
  );
  assert.equal(held.outcome, "held");
  assert.equal(held.shop.widgetEnabled, true);
  const input = {
    idempotencyKey: "recover-enabled-widget",
    prompt: "Style a table with the selected plates.",
    style: "minimal",
    inputJson: "{}",
  };
  await assert.rejects(
    core.reserveGeneration(tenant.id, input),
    (error: unknown) =>
      error instanceof core.AppError &&
      error.code === "SUBSCRIPTION_UNVERIFIED",
  );
  assert.equal(
    await core.claimGeneration(),
    null,
    "the queued image must not start",
  );
  const queued = await db.generationJob.findFirstOrThrow({
    where: { shopId: tenant.id, status: "queued" },
  });
  await db.generationJob.update({
    where: { id: queued.id },
    data: { status: "running", claimedAt: new Date() },
  });
  const late = await core.completeGeneration(queued.id, "late-output.png");
  assert.equal(
    late.status,
    "failed",
    "an already-running output must not be delivered",
  );
  assert.equal(await db.usageEvent.count({ where: { shopId: tenant.id } }), 1);
  assert.equal(
    await db.billingOutbox.count({ where: { shopId: tenant.id } }),
    1,
  );

  const nextStart = new Date(Date.now() - 60_000);
  const recovered = await billing.recheckSubscriptionForOperator(
    tenant.id,
    "owner",
    "Verify the authoritative next cycle before resuming generation",
    {
      fetcher: partnerReturning(
        subscription("growth", {
          startTime: nextStart.toISOString(),
          endTime: new Date(nextStart.getTime() + 30 * day).toISOString(),
        }),
      ),
    },
  );
  assert.equal(recovered.outcome, "verified");
  assert.equal(recovered.shop.widgetEnabled, true);
  const resumed = await core.reserveGeneration(tenant.id, input);
  assert.equal((await core.claimGeneration())?.id, resumed.id);
  assert.equal(
    (await core.completeGeneration(resumed.id, "recovered-output.png")).status,
    "succeeded",
  );
  assert.equal(await db.usageEvent.count({ where: { shopId: tenant.id } }), 2);
});

test("merchant disabling the widget and an operator pause during a hold survive verified recovery", async () => {
  const tenant = await shop();
  await db.shop.update({
    where: { id: tenant.id },
    data: { subscriptionStatus: "active", widgetEnabled: true },
  });
  const held = await billing.recheckSubscriptionForOperator(
    tenant.id,
    "owner",
    "Verify the changed plan before local settings are changed",
    { fetcher: partnerReturning(subscription("growth")) },
  );
  assert.equal(held.outcome, "held");
  await core.updateControls(tenant.id, {
    imageLimit: tenant.imageLimit,
    budgetCents: tenant.budgetCents,
    overageEnabled: tenant.overageEnabled,
    widgetEnabled: false,
  });
  await core.setShopStatus(tenant.id, "paused", "owner");
  const nextStart = new Date(Date.now() - 60_000);
  const recovered = await billing.recheckSubscriptionForOperator(
    tenant.id,
    "owner",
    "Verify a new cycle without overriding deliberate merchant or operator pauses",
    {
      fetcher: partnerReturning(
        subscription("growth", {
          startTime: nextStart.toISOString(),
          endTime: new Date(nextStart.getTime() + 30 * day).toISOString(),
        }),
      ),
    },
  );
  assert.equal(recovered.outcome, "verified");
  assert.equal(recovered.shop.widgetEnabled, false);
  assert.equal(recovered.shop.status, "paused");
  await assert.rejects(
    core.reserveGeneration(tenant.id, {
      idempotencyKey: "must-not-unpause",
      prompt: "Style a table with the selected plates.",
      style: "minimal",
      inputJson: "{}",
    }),
    (error: unknown) =>
      error instanceof core.AppError && error.code === "SHOP_PAUSED",
  );
  assert.equal(await core.claimGeneration(), null);
});

test("a no-usage plan change verifies entitlement but does not unpause the local store", async () => {
  const tenant = await shop(false);
  await db.shop.update({
    where: { id: tenant.id },
    data: { status: "paused" },
  });
  const result = await billing.recheckSubscriptionForOperator(
    tenant.id,
    "owner",
    "Verify a plan before any images were generated",
    { fetcher: partnerReturning(subscription()) },
  );
  assert.equal(result.outcome, "verified");
  assert.equal(result.shop.status, "paused");
  assert.match(result.message, /remains paused/);
});

test("Partner failure invalidates entitlement and records a failed review without changing image history", async () => {
  const tenant = await shop(),
    before = await ledger(tenant.id);
  await db.shop.update({
    where: { id: tenant.id },
    data: { widgetEnabled: true },
  });
  const fetcher = (async () =>
    new Response("Unavailable", { status: 503 })) as typeof fetch;
  await assert.rejects(
    billing.recheckSubscriptionForOperator(
      tenant.id,
      "owner",
      "Re-check after billing uncertainty",
      { fetcher },
    ),
    billing.BillingUnavailableError,
  );
  const current = await db.shop.findUniqueOrThrow({ where: { id: tenant.id } });
  assert.equal(current.subscriptionStatus, "unknown");
  assert.equal(current.subscriptionSyncedAt, null);
  assert.equal(current.widgetEnabled, true);
  await assert.rejects(
    core.reserveGeneration(tenant.id, {
      idempotencyKey: "unverified-enabled-widget",
      prompt: "Style a table with the selected plates.",
      style: "minimal",
      inputJson: "{}",
    }),
    (error: unknown) =>
      error instanceof core.AppError &&
      error.code === "SUBSCRIPTION_UNVERIFIED",
  );
  assert.equal(await core.claimGeneration(), null);
  assert.deepEqual(await ledger(tenant.id), before);
  assert.equal(
    await db.auditLog.count({
      where: { action: "billing.operator_recheck_failed" },
    }),
    1,
  );
});

test("demo plan switching cannot modify a nonfixture installed store", async () => {
  const tenant = await shop(false, "real-store.myshopify.com");
  process.env.DEMO_MODE = "true";
  await assert.rejects(
    billing.setDemoPlan(tenant.id, "scale"),
    billing.BillingConfigurationError,
  );
  assert.equal(
    (await db.shop.findUniqueOrThrow({ where: { id: tenant.id } })).planKey,
    "starter",
  );
  const fixture = await shop(false);
  assert.equal(
    (await billing.setDemoPlan(fixture.id, "growth")).planKey,
    "growth",
  );
});

test("historical image events stay blocked after next-cycle verification without touching accepted events", async () => {
  const tenant = await shop();
  const accepted = await db.billingOutbox.findFirstOrThrow({
    where: { shopId: tenant.id },
  });
  const period = await db.usagePeriod.findFirstOrThrow({
    where: { shopId: tenant.id },
  });
  const completed = await db.generationJob.create({
    data: {
      shopId: tenant.id,
      periodId: period.id,
      idempotencyKey: "pending-image",
      status: "succeeded",
      prompt: "Test image",
      style: "quiet",
      inputJson: "{}",
      outputKey: "pending-output",
    },
  });
  const usage = await db.usageEvent.create({
    data: { shopId: tenant.id, jobId: completed.id, periodId: period.id },
  });
  await db.usagePeriod.update({
    where: { id: period.id },
    data: { succeeded: { increment: 1 } },
  });
  const pending = await db.billingOutbox.create({
    data: {
      shopId: tenant.id,
      usageEventId: usage.id,
      idempotencyKey: `image:${completed.id}`,
    },
  });
  const { processBillingOutbox } =
    await import("../app/services/billing-events.server");
  const sent: string[] = [];
  const sender = async (event: { idempotencyKey: string }) => {
    sent.push(event.idempotencyKey);
    return { state: "accepted" as const };
  };
  const held = await billing.recheckSubscriptionForOperator(
    tenant.id,
    "owner",
    "Review the changed plan with pending image usage",
    { fetcher: partnerReturning(subscription("growth")) },
  );
  assert.equal(held.outcome, "held");
  assert.equal(held.heldBillingEvents, 1);
  assert.equal((await processBillingOutbox({ sender })).processed, 0);
  assert.deepEqual(sent, []);
  const blocked = await db.billingOutbox.findUniqueOrThrow({
    where: { id: pending.id },
  });
  assert.equal(blocked.status, "blocked");
  assert.match(blocked.lastError || "", /PLAN_CHANGE_REVIEW_REQUIRED/);
  assert.equal(blocked.idempotencyKey, pending.idempotencyKey);
  assert.equal(blocked.usageEventId, pending.usageEventId);
  assert.equal(blocked.value, pending.value);
  assert.equal(blocked.attempts, pending.attempts);
  assert.equal(blocked.createdAt.getTime(), pending.createdAt.getTime());
  await db.shop.update({
    where: { id: tenant.id },
    data: { subscriptionStatus: "unknown" },
  });
  assert.equal((await processBillingOutbox({ sender })).processed, 0);
  assert.deepEqual(sent, []);
  const restored = await billing.recheckSubscriptionForOperator(
    tenant.id,
    "owner",
    "Verify the restored original plan",
    { fetcher: partnerReturning(subscription("starter")) },
  );
  assert.equal(restored.outcome, "verified");
  assert.equal(restored.heldBillingEvents, 1);
  assert.equal((await processBillingOutbox({ sender })).processed, 0);
  const nextStart = new Date(Date.now() - 60_000),
    nextEnd = new Date(nextStart.getTime() + 30 * day);
  const next = await billing.recheckSubscriptionForOperator(
    tenant.id,
    "owner",
    "Verify the next cycle without releasing historical usage",
    {
      fetcher: partnerReturning(
        subscription("growth", {
          startTime: nextStart.toISOString(),
          endTime: nextEnd.toISOString(),
        }),
      ),
    },
  );
  assert.equal(next.outcome, "verified");
  assert.equal(next.heldBillingEvents, 1);
  assert.equal((await processBillingOutbox({ sender })).processed, 0);
  assert.deepEqual(sent, []);
  assert.deepEqual(
    await db.billingOutbox.findUniqueOrThrow({ where: { id: pending.id } }),
    blocked,
  );
  assert.deepEqual(
    await db.billingOutbox.findUniqueOrThrow({ where: { id: accepted.id } }),
    accepted,
  );
});

test("an audit write failure rolls back a proposed plan change and leaves entitlement disabled", async () => {
  const tenant = await shop(false),
    before = await ledger(tenant.id);
  await db.$executeRawUnsafe(
    "CREATE TRIGGER reject_billing_audit BEFORE INSERT ON AuditLog WHEN NEW.action = 'billing.operator_recheck' BEGIN SELECT RAISE(FAIL, 'test audit unavailable'); END",
  );
  try {
    await assert.rejects(
      billing.recheckSubscriptionForOperator(
        tenant.id,
        "owner",
        "Verify audit failure handling",
        { fetcher: partnerReturning(subscription()) },
      ),
    );
  } finally {
    await db.$executeRawUnsafe("DROP TRIGGER reject_billing_audit");
  }
  const current = await db.shop.findUniqueOrThrow({ where: { id: tenant.id } });
  assert.equal(
    current.planKey,
    "starter",
    "unaudited plan update must roll back",
  );
  assert.equal(current.subscriptionStatus, "unknown");
  assert.equal(current.subscriptionSyncedAt, null);
  assert.deepEqual(await ledger(tenant.id), before);
  assert.equal(
    await db.auditLog.count({
      where: { action: "billing.operator_recheck_failed" },
    }),
    1,
  );
});

test("a plan-change hold preserves an in-flight lease and rejects a late transport acknowledgement", async () => {
  const tenant = await shop();
  await db.shop.update({
    where: { id: tenant.id },
    data: { subscriptionStatus: "active" },
  });
  const period = await db.usagePeriod.findFirstOrThrow({
    where: { shopId: tenant.id },
  });
  const completed = await db.generationJob.create({
    data: {
      shopId: tenant.id,
      periodId: period.id,
      idempotencyKey: "in-flight",
      status: "succeeded",
      prompt: "Test image",
      style: "quiet",
      inputJson: "{}",
    },
  });
  const usage = await db.usageEvent.create({
    data: { shopId: tenant.id, jobId: completed.id, periodId: period.id },
  });
  const pending = await db.billingOutbox.create({
    data: {
      shopId: tenant.id,
      usageEventId: usage.id,
      idempotencyKey: `image:${completed.id}`,
    },
  });
  const { processBillingOutbox } =
    await import("../app/services/billing-events.server");
  let acknowledge!: () => void, announce!: () => void;
  const acknowledgement = new Promise<void>((resolve) => {
    acknowledge = resolve;
  });
  const admitted = new Promise<void>((resolve) => {
    announce = resolve;
  });
  const processing = processBillingOutbox({
    sender: async () => {
      announce();
      await acknowledgement;
      return { state: "accepted" };
    },
  });
  try {
    await Promise.race([
      admitted,
      processing.then(() => {
        throw new Error("The event was not admitted");
      }),
    ]);
    const sending = await db.billingOutbox.findUniqueOrThrow({
      where: { id: pending.id },
    });
    const result = await billing.recheckSubscriptionForOperator(
      tenant.id,
      "owner",
      "Review in-flight image usage after a plan change",
      { fetcher: partnerReturning(subscription()) },
    );
    assert.equal(result.heldBillingEvents, 1);
    const blocked = await db.billingOutbox.findUniqueOrThrow({
      where: { id: pending.id },
    });
    assert.equal(blocked.status, "blocked");
    assert.match(blocked.lastError || "", /in-flight/);
    assert.equal(blocked.leaseToken, sending.leaseToken);
    assert.equal(blocked.lockedAt?.getTime(), sending.lockedAt?.getTime());
    assert.equal(blocked.attempts, sending.attempts);
  } finally {
    acknowledge();
  }
  const late = await processing;
  assert.equal(
    late.processed,
    0,
    "an admitted request cannot erase a later financial review hold",
  );
  assert.equal(
    (await db.billingOutbox.findUniqueOrThrow({ where: { id: pending.id } }))
      .status,
    "blocked",
  );
});

test("ordinary pending delivery resumes after transient unknown entitlement without a plan change", async () => {
  const tenant = await shop();
  const row = await db.billingOutbox.findFirstOrThrow({
    where: { shopId: tenant.id },
  });
  await db.billingOutbox.update({
    where: { id: row.id },
    data: { status: "pending", acceptedAt: null },
  });
  await db.shop.update({
    where: { id: tenant.id },
    data: { subscriptionStatus: "unknown", subscriptionSyncedAt: null },
  });
  const { processBillingOutbox } =
    await import("../app/services/billing-events.server");
  const sent: string[] = [];
  const sender = async (event: { idempotencyKey: string }) => {
    sent.push(event.idempotencyKey);
    return { state: "accepted" as const };
  };
  assert.equal((await processBillingOutbox({ sender })).processed, 0);
  const result = await billing.recheckSubscriptionForOperator(
    tenant.id,
    "owner",
    "Verify unchanged plan after a transient API failure",
    { fetcher: partnerReturning(subscription("starter")) },
  );
  assert.equal(result.outcome, "verified");
  assert.equal(result.heldBillingEvents, 0);
  assert.equal((await processBillingOutbox({ sender })).accepted, 1);
  assert.deepEqual(sent, [row.idempotencyKey]);
});
