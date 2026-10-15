import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import {
  customPlanDisplay,
  isActiveCustomPlanAssignment,
} from "../app/domain/custom-plans";

let temporary: string;
let db: (typeof import("../app/db.server"))["default"];
let custom: typeof import("../app/services/custom-plans.server");
let serial = 0;
const actor = "operator";
const day = 86_400_000;

before(async () => {
  temporary = await mkdtemp(join(tmpdir(), "scene-custom-plans-"));
  const database = join(temporary, "test.sqlite");
  await writeFile(database, "");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  process.env.NODE_ENV = "test";
  process.env.DEMO_MODE = "false";
  process.env.SHOPIFY_PRICING_ENABLED = "false";
  const migrated = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    {
      env: process.env,
      encoding: "utf8",
    },
  );
  assert.equal(migrated.status, 0, migrated.stdout + migrated.stderr);
  db = (await import("../app/db.server")).default;
  custom = await import("../app/services/custom-plans.server");
});

beforeEach(async () => {
  await db.shop.deleteMany();
  await db.customPlan.deleteMany();
  await db.auditLog.deleteMany();
});

after(async () => {
  await db?.$disconnect();
  if (temporary) {
    assert.equal(dirname(resolve(temporary)), resolve(tmpdir()));
    assert.ok(basename(temporary).startsWith("scene-custom-plans-"));
    await rm(temporary, { recursive: true, force: true });
  }
});

const planInput = {
  name: "Launch gift",
  description: "A complimentary launch allowance.",
  includedImages: 100,
  durationDays: 30,
};
const errorCode = (expected: string) => (error: unknown) =>
  error instanceof custom.CustomPlanError && error.code === expected;
async function shop() {
  const number = ++serial;
  return db.shop.create({
    data: {
      domain: `custom-fixture-${number}.myshopify.com`,
      name: `Store ${number}`,
      shopifyShopId: `gid://shopify/Shop/${number}`,
      periodStart: new Date(Date.now() - day),
      periodEnd: new Date(Date.now() + 29 * day),
      imageLimit: 25,
      budgetCents: 200,
      planKey: "starter",
      subscriptionStatus: "cancelled",
      widgetEnabled: true,
    },
  });
}
async function input(
  shopId: string,
  planId: string,
  requestKey = randomUUID(),
) {
  const record = await db.shop.findUniqueOrThrow({ where: { id: shopId } });
  return {
    shopId,
    planId,
    requestKey,
    expectedUpdatedAt: record.updatedAt.toISOString(),
    actor,
    reason: "Complimentary launch access",
  };
}
async function activate(shopId: string, planId: string) {
  return custom.activateCustomPlan(await input(shopId, planId));
}
async function revokeInput(
  shopId: string,
  assignmentId: string,
  requestKey = randomUUID(),
) {
  const record = await db.shop.findUniqueOrThrow({ where: { id: shopId } });
  return {
    shopId,
    assignmentId,
    requestKey,
    expectedUpdatedAt: record.updatedAt,
    actor,
    reason: "End complimentary access",
  };
}

test("catalog validates bounded free terms and archive never changes active assignments", async () => {
  for (const invalid of [
    { ...planInput, includedImages: 0 },
    { ...planInput, includedImages: 100001 },
    { ...planInput, includedImages: 1.5 },
    { ...planInput, durationDays: 0 },
    { ...planInput, durationDays: 366 },
    { ...planInput, name: " " },
    { ...planInput, description: "x".repeat(501) },
  ])
    await assert.rejects(
      custom.createCustomPlan(invalid, actor),
      errorCode("VALIDATION"),
    );
  assert.equal(await db.customPlan.count(), 0);
  assert.equal(await db.auditLog.count(), 0);
  const plan = await custom.createCustomPlan(planInput, actor);
  const tenant = await shop();
  const assigned = await activate(tenant.id, plan.id);
  const archived = await custom.archiveCustomPlan(plan.id, actor);
  assert.ok(archived.archivedAt);
  assert.equal(
    (await custom.archiveCustomPlan(plan.id, actor)).archivedAt?.getTime(),
    archived.archivedAt.getTime(),
  );
  assert.equal(
    await db.auditLog.count({ where: { action: "custom_plan.archived" } }),
    1,
  );
  assert.deepEqual(
    await db.customPlanAssignment.findUnique({ where: { id: assigned.id } }),
    assigned,
  );
  assert.equal((await custom.listCustomPlans()).length, 1);
  const other = await shop();
  await assert.rejects(activate(other.id, plan.id), errorCode("PLAN_ARCHIVED"));
  const context = await custom.getCustomPlanContext(tenant.id);
  assert.equal(context.plans.length, 0);
  assert.equal(context.activeAssignment?.id, assigned.id);
});

test("activation creates a distinct zero-charge window and preserves Shopify contract, limits, and outbox", async () => {
  const tenant = await shop();
  const paidPeriod = await db.usagePeriod.create({
    data: {
      shopId: tenant.id,
      start: tenant.periodStart,
      end: tenant.periodEnd,
      succeeded: 7,
      estimatedCents: 40,
    },
  });
  const oldJob = await db.generationJob.create({
    data: {
      shopId: tenant.id,
      periodId: paidPeriod.id,
      idempotencyKey: "paid-before-gift",
      status: "succeeded",
      prompt: "Old image",
      style: "minimal",
      inputJson: "{}",
    },
  });
  const oldUsage = await db.usageEvent.create({
    data: {
      jobId: oldJob.id,
      shopId: tenant.id,
      periodId: paidPeriod.id,
      estimatedCents: 20,
    },
  });
  const oldOutbox = await db.billingOutbox.create({
    data: {
      usageEventId: oldUsage.id,
      shopId: tenant.id,
      idempotencyKey: `image:${oldJob.id}`,
    },
  });
  const plan = await custom.createCustomPlan(planInput, actor);
  const assigned = await activate(tenant.id, plan.id);
  const updated = await db.shop.findUniqueOrThrow({ where: { id: tenant.id } });
  for (const field of [
    "planKey",
    "subscriptionStatus",
    "subscriptionId",
    "imageLimit",
    "budgetCents",
    "overageEnabled",
    "widgetEnabled",
    "status",
  ] as const)
    assert.equal(updated[field], tenant[field]);
  assert.equal(updated.periodStart.getTime(), tenant.periodStart.getTime());
  assert.equal(updated.periodEnd.getTime(), tenant.periodEnd.getTime());
  assert.equal(updated.subscriptionSyncedAt, null);
  assert.ok(updated.updatedAt > tenant.updatedAt);
  assert.notEqual(assigned.startsAt.getTime(), tenant.periodStart.getTime());
  assert.equal(
    assigned.endsAt.getTime() - assigned.startsAt.getTime(),
    30 * day,
  );
  const context = await custom.getCustomPlanContext(tenant.id);
  assert.equal(context.window?.generated, 0);
  const period = await db.usagePeriod.findUniqueOrThrow({
    where: { id: context.window!.periodId },
  });
  assert.equal(period.entitlementSource, "complimentary");
  assert.equal(period.estimatedCents, 0);
  assert.deepEqual(
    await db.billingOutbox.findUnique({ where: { id: oldOutbox.id } }),
    oldOutbox,
  );
  assert.deepEqual(
    await db.usagePeriod.findUnique({ where: { id: paidPeriod.id } }),
    paidPeriod,
  );
  assert.equal(await db.usageEvent.count(), 1);
});

test("replacing and reactivating a free plan preserve the original window and all counters", async () => {
  const tenant = await shop();
  const firstPlan = await custom.createCustomPlan(planInput, actor);
  const secondPlan = await custom.createCustomPlan(
    {
      ...planInput,
      name: "Larger gift",
      includedImages: 200,
      durationDays: 90,
    },
    actor,
  );
  const first = await activate(tenant.id, firstPlan.id);
  const window = (await custom.getCustomPlanContext(tenant.id)).window!;
  await db.usagePeriod.update({
    where: { id: window.periodId },
    data: { succeeded: 40 },
  });
  const second = await activate(tenant.id, secondPlan.id);
  assert.equal(second.includedImages, 200);
  assert.equal(second.durationDays, 90);
  assert.equal(second.startsAt.getTime(), first.startsAt.getTime());
  assert.equal(second.endsAt.getTime(), first.endsAt.getTime());
  assert.equal(
    (
      await db.customPlanAssignment.findUniqueOrThrow({
        where: { id: first.id },
      })
    ).status,
    "replaced",
  );
  await custom.revokeCustomPlan(await revokeInput(tenant.id, second.id));
  assert.equal(
    (await custom.getCustomPlanContext(tenant.id)).activeAssignment,
    null,
  );
  const reactivated = await activate(tenant.id, firstPlan.id);
  assert.equal(reactivated.startsAt.getTime(), first.startsAt.getTime());
  assert.equal(reactivated.endsAt.getTime(), first.endsAt.getTime());
  const preserved = await db.usagePeriod.findUniqueOrThrow({
    where: { id: window.periodId },
  });
  assert.equal(preserved.succeeded, 40);
  assert.equal(
    await db.usagePeriod.count({
      where: { shopId: tenant.id, entitlementSource: "complimentary" },
    }),
    1,
  );
});

test("a genuinely expired window permits a new allowance without deleting prior usage", async () => {
  const tenant = await shop();
  const plan = await custom.createCustomPlan(planInput, actor);
  const first = await activate(tenant.id, plan.id);
  const originalPeriod = (await custom.getCustomPlanContext(tenant.id)).window!;
  const expired = new Date(Date.now() - 1);
  await db.customPlanAssignment.update({
    where: { id: first.id },
    data: { endsAt: expired },
  });
  await db.usagePeriod.update({
    where: { id: originalPeriod.periodId },
    data: { end: expired, succeeded: 100 },
  });
  assert.equal(await custom.getActiveCustomPlanAssignment(tenant.id), null);
  const second = await activate(tenant.id, plan.id);
  assert.notEqual(second.startsAt.getTime(), first.startsAt.getTime());
  assert.equal(
    second.endsAt.getTime() - second.startsAt.getTime(),
    plan.durationDays * day,
  );
  assert.equal(
    (
      await db.usagePeriod.findUniqueOrThrow({
        where: { id: originalPeriod.periodId },
      })
    ).succeeded,
    100,
  );
  assert.equal(await db.usagePeriod.count({ where: { shopId: tenant.id } }), 2);
});

test("request receipts make concurrent retries and same-plan no-ops idempotent", async () => {
  const tenant = await shop();
  const plan = await custom.createCustomPlan(planInput, actor);
  const request = await input(tenant.id, plan.id);
  const results = await Promise.all(
    Array.from({ length: 3 }, () => custom.activateCustomPlan(request)),
  );
  assert.equal(new Set(results.map((result) => result.id)).size, 1);
  assert.equal(await db.customPlanAssignment.count(), 1);
  assert.equal(
    await db.auditLog.count({ where: { action: "custom_plan.activated" } }),
    1,
  );
  await assert.rejects(
    custom.activateCustomPlan({ ...request, reason: "Different terms" }),
    errorCode("REQUEST_CONFLICT"),
  );
  const noOp = await input(tenant.id, plan.id);
  assert.equal((await custom.activateCustomPlan(noOp)).id, results[0].id);
  assert.equal(await db.customPlanAssignment.count(), 1);
  const secondPlan = await custom.createCustomPlan(
    { ...planInput, name: "Changed allowance", includedImages: 101 },
    actor,
  );
  const second = await activate(tenant.id, secondPlan.id);
  assert.equal((await custom.activateCustomPlan(noOp)).id, results[0].id);
  assert.equal(
    (await custom.getActiveCustomPlanAssignment(tenant.id))?.id,
    second.id,
  );
  assert.equal(await db.customPlanAssignment.count(), 2);
});

test("different concurrent activations and stale pages cannot overwrite a newer assignment", async () => {
  const tenant = await shop();
  const one = await custom.createCustomPlan(planInput, actor);
  const two = await custom.createCustomPlan(
    { ...planInput, name: "Second gift" },
    actor,
  );
  const requests = [
    await input(tenant.id, one.id),
    await input(tenant.id, two.id),
  ];
  const results = await Promise.allSettled(
    requests.map((request) => custom.activateCustomPlan(request)),
  );
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    results.filter((result) => result.status === "rejected").length,
    1,
  );
  assert.equal(
    await db.customPlanAssignment.count({ where: { status: "active" } }),
    1,
  );
  await assert.rejects(
    custom.activateCustomPlan({ ...requests[0], requestKey: randomUUID() }),
    errorCode("STALE_STATE"),
  );
});

test("pending jobs and orphaned reservations block activation and revocation atomically", async () => {
  const tenant = await shop();
  const plan = await custom.createCustomPlan(planInput, actor);
  const paidPeriod = await db.usagePeriod.create({
    data: {
      shopId: tenant.id,
      start: tenant.periodStart,
      end: tenant.periodEnd,
    },
  });
  for (const status of ["queued", "running", "uncertain"]) {
    const job = await db.generationJob.create({
      data: {
        shopId: tenant.id,
        periodId: paidPeriod.id,
        idempotencyKey: status,
        status,
        prompt: "Pending test",
        style: "minimal",
        inputJson: "{}",
      },
    });
    await assert.rejects(
      activate(tenant.id, plan.id),
      errorCode("IMAGES_PENDING"),
    );
    await db.generationJob.delete({ where: { id: job.id } });
  }
  await db.usagePeriod.update({
    where: { id: paidPeriod.id },
    data: { reserved: 1 },
  });
  await assert.rejects(
    activate(tenant.id, plan.id),
    errorCode("IMAGES_PENDING"),
  );
  assert.equal(await db.customPlanAssignment.count(), 0);
  assert.equal(
    (
      await db.shop.findUniqueOrThrow({ where: { id: tenant.id } })
    ).updatedAt.getTime(),
    tenant.updatedAt.getTime(),
  );
  await db.usagePeriod.update({
    where: { id: paidPeriod.id },
    data: { reserved: 0 },
  });
  const assigned = await activate(tenant.id, plan.id);
  await db.usagePeriod.update({
    where: { id: paidPeriod.id },
    data: { reserved: 1 },
  });
  await assert.rejects(
    custom.revokeCustomPlan(await revokeInput(tenant.id, assigned.id)),
    errorCode("IMAGES_PENDING"),
  );
  assert.equal(
    (await custom.getActiveCustomPlanAssignment(tenant.id))?.id,
    assigned.id,
  );
});

test("revocation is scoped, audited, idempotent, and never changes the Shopify subscription", async () => {
  const tenant = await shop(),
    other = await shop();
  const plan = await custom.createCustomPlan(planInput, actor);
  const assigned = await activate(tenant.id, plan.id);
  await assert.rejects(
    custom.revokeCustomPlan(await revokeInput(other.id, assigned.id)),
    errorCode("NOT_FOUND"),
  );
  const request = await revokeInput(tenant.id, assigned.id);
  const result = await custom.revokeCustomPlan(request);
  assert.equal(result.status, "revoked");
  assert.ok(result.revokedAt);
  assert.equal(result.revokeRequestKey, request.requestKey);
  assert.deepEqual(await custom.revokeCustomPlan(request), result);
  assert.equal(
    await db.auditLog.count({ where: { action: "custom_plan.revoked" } }),
    1,
  );
  assert.equal(
    (await db.shop.findUniqueOrThrow({ where: { id: tenant.id } }))
      .subscriptionStatus,
    "cancelled",
  );
  assert.equal(await custom.getActiveCustomPlanAssignment(tenant.id), null);
  const context = await custom.getCustomPlanContext(tenant.id);
  assert.ok(context.window);
  assert.equal(context.assignments[0].status, "revoked");
});

test("uninstalled or missing-identity merchants cannot get custom access and paused stores stay paused", async () => {
  const plan = await custom.createCustomPlan(planInput, actor);
  const tenant = await shop();
  await db.shop.update({
    where: { id: tenant.id },
    data: { shopifyShopId: null },
  });
  await assert.rejects(
    activate(tenant.id, plan.id),
    errorCode("NOT_INSTALLED"),
  );
  await db.shop.update({
    where: { id: tenant.id },
    data: { shopifyShopId: "gid://shopify/Shop/1", status: "uninstalled" },
  });
  await assert.rejects(
    activate(tenant.id, plan.id),
    errorCode("NOT_INSTALLED"),
  );
  await db.shop.update({
    where: { id: tenant.id },
    data: { status: "paused" },
  });
  const assigned = await activate(tenant.id, plan.id);
  assert.equal(
    (await db.shop.findUniqueOrThrow({ where: { id: tenant.id } })).status,
    "paused",
  );
  assert.equal(
    (await custom.getActiveCustomPlanAssignment(tenant.id))?.id,
    assigned.id,
  );
  await db.shop.update({
    where: { id: tenant.id },
    data: { status: "uninstalled" },
  });
  assert.equal(await custom.getActiveCustomPlanAssignment(tenant.id), null);
  assert.equal(
    (await custom.getCustomPlanContext(tenant.id)).activeAssignment,
    null,
  );
});

test("corrupt or mismatched window provenance fails closed without replacing the active plan", async () => {
  const tenant = await shop();
  const one = await custom.createCustomPlan(planInput, actor);
  const two = await custom.createCustomPlan(
    { ...planInput, name: "Next gift" },
    actor,
  );
  const assigned = await activate(tenant.id, one.id);
  const period = (await custom.getCustomPlanContext(tenant.id)).window!;
  await db.usagePeriod.update({
    where: { id: period.periodId },
    data: { entitlementSource: "shopify" },
  });
  await assert.rejects(
    activate(tenant.id, two.id),
    errorCode("WINDOW_CONFLICT"),
  );
  assert.equal(
    (await custom.getActiveCustomPlanAssignment(tenant.id))?.id,
    assigned.id,
  );
  assert.equal(await db.customPlanAssignment.count(), 1);
});

test("tenant purge cascades assignments and request history while retaining templates and another store", async () => {
  const owner = await shop(),
    other = await shop();
  const plan = await custom.createCustomPlan(planInput, actor);
  const assigned = await activate(owner.id, plan.id);
  const otherAssignment = await activate(other.id, plan.id);
  const period = (await custom.getCustomPlanContext(owner.id)).window!;
  await db.generationJob.create({
    data: {
      shopId: owner.id,
      periodId: period.periodId,
      customPlanAssignmentId: assigned.id,
      idempotencyKey: "purge",
      prompt: "Test purge",
      style: "minimal",
      inputJson: "{}",
    },
  });
  await db.shop.delete({ where: { id: owner.id } });
  assert.equal(
    await db.customPlanAssignment.findUnique({ where: { id: assigned.id } }),
    null,
  );
  assert.equal(await db.auditLog.count({ where: { shopId: owner.id } }), 0);
  assert.equal(
    await db.generationJob.count({ where: { shopId: owner.id } }),
    0,
  );
  assert.ok(await db.customPlan.findUnique({ where: { id: plan.id } }));
  assert.equal(
    (await custom.getActiveCustomPlanAssignment(other.id))?.id,
    otherAssignment.id,
  );
});

test("domain representation stays free and active checks enforce exact window boundaries", () => {
  const startsAt = new Date("2026-10-15T00:00:00.000Z"),
    endsAt = new Date("2026-11-14T00:00:00.000Z");
  const assignment = {
    id: "assignment",
    planId: "template",
    name: "Gift",
    includedImages: 50,
    durationDays: 30,
    startsAt,
    endsAt,
    status: "active",
  };
  assert.equal(isActiveCustomPlanAssignment(assignment, startsAt), true);
  assert.equal(isActiveCustomPlanAssignment(assignment, endsAt), false);
  assert.equal(
    isActiveCustomPlanAssignment(assignment, new Date(startsAt.getTime() - 1)),
    false,
  );
  assert.equal(
    isActiveCustomPlanAssignment(
      { ...assignment, status: "revoked" },
      startsAt,
    ),
    false,
  );
  assert.equal(isActiveCustomPlanAssignment(null, startsAt), false);
  const plan = customPlanDisplay(assignment);
  assert.equal(plan.key, "custom:template");
  assert.equal(plan.monthlyCents, 0);
  assert.equal(plan.extraImageCents, 0);
  assert.equal(plan.complimentary, true);
});
