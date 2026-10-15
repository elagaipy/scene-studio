import assert from "node:assert/strict";
import { randomUUID, scryptSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import type { ActionFunctionArgs } from "react-router";

const origin = "https://custom-plan.example.test";
let directory: string;
let db: (typeof import("../app/db.server"))["default"];
let security: typeof import("../app/services/security.server");
let library: typeof import("../app/services/operator-plans-page.server");
let merchant: typeof import("../app/services/operator-shop-page.server");
let cookie: string;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "scene-custom-admin-"));
  const database = join(directory, "test.sqlite");
  await writeFile(database, "");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  process.env.NODE_ENV = "production";
  process.env.DEMO_MODE = "false";
  process.env.SHOPIFY_APP_URL = origin;
  process.env.OPERATOR_SESSION_SECRET = "isolated-custom-plan-actions-fixture";
  process.env.OPERATOR_PASSWORD_HASH = `fixture:${scryptSync("isolated-fixture-password", "fixture", 64).toString("hex")}`;
  const migration = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(migration.status, 0, migration.stdout + migration.stderr);
  db = (await import("../app/db.server")).default;
  security = await import("../app/services/security.server");
  library = await import("../app/services/operator-plans-page.server");
  merchant = await import("../app/services/operator-shop-page.server");
  cookie = (await security.createOperatorSession()).split(";")[0];
});
beforeEach(async () => {
  await db.auditLog.deleteMany();
  await db.shop.deleteMany();
  await db.customPlan.deleteMany();
  await db.rateLimitBucket.deleteMany();
});
after(async () => {
  await db?.$disconnect();
  if (directory) {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith("scene-custom-admin-"));
    await rm(directory, { recursive: true, force: true });
  }
});

function args(
  path: string,
  fields?: Record<string, string>,
  authenticated = true,
  sourceOrigin = origin,
  shopId?: string,
): ActionFunctionArgs {
  const url = new URL(path, origin);
  return {
    request: new Request(url, {
      method: fields ? "POST" : "GET",
      headers: {
        ...(authenticated ? { Cookie: cookie } : {}),
        ...(fields ? { Origin: sourceOrigin } : {}),
      },
      ...(fields ? { body: new URLSearchParams(fields) } : {}),
    }),
    url,
    pattern: url.pathname,
    params: shopId ? { id: shopId } : {},
    context: {},
  };
}
const createFields = {
  intent: "create",
  name: "Partner gift",
  description: "Launch allowance",
  includedImages: "250",
  durationDays: "30",
  actor: "forged-actor",
};
async function fixture() {
  const shop = await db.shop.create({
    data: {
      domain: "fixture.myshopify.com",
      name: "Fixture",
      shopifyShopId: "gid://shopify/Shop/123456",
      periodStart: new Date(),
      periodEnd: new Date(Date.now() + 86400000),
      imageLimit: 17,
      subscriptionStatus: "trial",
    },
  });
  const plan = await db.customPlan.create({
    data: {
      name: "Free fixture",
      description: "",
      includedImages: 200,
      durationDays: 30,
    },
  });
  return { shop, plan };
}

test("custom plan screens and mutations require the signed operator session", async () => {
  for (const operation of [
    () => library.loader(args("/operator/plans", undefined, false)),
    () => library.action(args("/operator/plans", createFields, false)),
    () =>
      merchant.action(
        args(
          "/operator/shops/any",
          { intent: "customPlanActivate" },
          false,
          origin,
          "any",
        ),
      ),
  ]) {
    await assert.rejects(
      operation,
      (error: unknown) =>
        error instanceof Response &&
        error.status === 302 &&
        error.headers.get("Location") === "/operator/login",
    );
  }
  assert.equal(await db.customPlan.count(), 0);
});

test("library and merchant actions reject cross-origin mutations before changes", async () => {
  const { shop, plan } = await fixture();
  for (const operation of [
    () =>
      library.action(
        args("/operator/plans", createFields, true, "https://attacker.example"),
      ),
    () =>
      library.action(
        args(
          "/operator/plans",
          { intent: "archive", planId: plan.id, confirmed: "yes" },
          true,
          "https://attacker.example",
        ),
      ),
    () =>
      merchant.action(
        args(
          `/operator/shops/${shop.id}`,
          { intent: "customPlanActivate", planId: plan.id },
          true,
          "https://attacker.example",
          shop.id,
        ),
      ),
  ]) {
    await assert.rejects(
      operation,
      (error: unknown) => error instanceof Response && error.status === 403,
    );
  }
  assert.equal(
    (await db.customPlan.findUniqueOrThrow({ where: { id: plan.id } }))
      .archivedAt,
    null,
  );
  assert.equal(await db.customPlanAssignment.count(), 0);
});

test("library validates limits, records the authenticated actor, and requires archive confirmation", async () => {
  const invalid = await library.action(
    args("/operator/plans", {
      ...createFields,
      name: "",
      includedImages: "1.5",
      durationDays: "366",
    }),
  );
  assert.equal(invalid.init?.status, 400);
  assert.ok(invalid.data.fields?.name);
  assert.ok(invalid.data.fields?.includedImages);
  assert.ok(invalid.data.fields?.durationDays);
  assert.equal(await db.customPlan.count(), 0);
  const created = await library.action(args("/operator/plans", createFields));
  assert.equal(created.init?.status, 200);
  assert.match(
    created.init?.headers instanceof Headers
      ? created.init.headers.get("Cache-Control") || ""
      : "",
    /no-store/,
  );
  const plan = await db.customPlan.findFirstOrThrow();
  assert.equal(plan.includedImages, 250);
  assert.equal((await db.auditLog.findFirstOrThrow()).actor, "owner");
  const noConfirmation = await library.action(
    args("/operator/plans", { intent: "archive", planId: plan.id }),
  );
  assert.equal(noConfirmation.init?.status, 400);
  assert.equal(
    (await db.customPlan.findUniqueOrThrow({ where: { id: plan.id } }))
      .archivedAt,
    null,
  );
  const archived = await library.action(
    args("/operator/plans", {
      intent: "archive",
      planId: plan.id,
      confirmed: "yes",
    }),
  );
  assert.equal(archived.init?.status, 200);
  assert.ok(
    (await db.customPlan.findUniqueOrThrow({ where: { id: plan.id } }))
      .archivedAt,
  );
});

test("merchant activation and revocation preserve safety limits and enforce reason, staleness, and confirmation", async () => {
  const { shop, plan } = await fixture();
  const fields = {
    intent: "customPlanActivate",
    planId: plan.id,
    allowanceReason: "Partner launch gift",
    requestKey: randomUUID(),
    expectedUpdatedAt: shop.updatedAt.toISOString(),
    actor: "forged-actor",
  };
  const path = `/operator/shops/${shop.id}`;
  const invalid = await merchant.action(
    args(path, { ...fields, allowanceReason: "" }, true, origin, shop.id),
  );
  assert.ok("data" in invalid && invalid.init?.status === 400);
  assert.equal(await db.customPlanAssignment.count(), 0);
  const active = await merchant.action(
    args(path, fields, true, origin, shop.id),
  );
  assert.ok("data" in active && active.init?.status === 200);
  const assignment = await db.customPlanAssignment.findFirstOrThrow();
  assert.equal(assignment.actor, "owner");
  assert.equal(
    (await db.shop.findUniqueOrThrow({ where: { id: shop.id } })).imageLimit,
    17,
  );
  const stale = await merchant.action(
    args(path, { ...fields, requestKey: randomUUID() }, true, origin, shop.id),
  );
  assert.ok("data" in stale && stale.init?.status === 409);
  const latest = await db.shop.findUniqueOrThrow({ where: { id: shop.id } });
  const revoke = {
    intent: "customPlanRevoke",
    assignmentId: assignment.id,
    allowanceReason: "Partner launch ended",
    requestKey: randomUUID(),
    expectedUpdatedAt: latest.updatedAt.toISOString(),
  };
  const denied = await merchant.action(
    args(path, revoke, true, origin, shop.id),
  );
  assert.ok("data" in denied && denied.init?.status === 400);
  assert.equal(
    (
      await db.customPlanAssignment.findUniqueOrThrow({
        where: { id: assignment.id },
      })
    ).status,
    "active",
  );
  const revoked = await merchant.action(
    args(path, { ...revoke, confirmed: "yes" }, true, origin, shop.id),
  );
  assert.ok("data" in revoked && revoked.init?.status === 200);
  assert.equal(
    (
      await db.customPlanAssignment.findUniqueOrThrow({
        where: { id: assignment.id },
      })
    ).status,
    "revoked",
  );
});

test("local demo cannot change the plan library or a real merchant", async () => {
  const { shop } = await fixture();
  const script = `
    import assert from "node:assert/strict";
    import db from "./app/db.server.ts";
    import { action as plansAction } from "./app/services/operator-plans-page.server.ts";
    import { action as shopAction } from "./app/services/operator-shop-page.server.ts";
    const args = (path, fields, id) => {
      const url = new URL(path, "http://localhost:3019");
      return { request: new Request(url, { method: "POST", headers: { Origin: url.origin }, body: new URLSearchParams(fields) }), url, pattern: url.pathname, params: id ? { id } : {}, context: {} };
    };
    try {
      const result = await plansAction(args("/operator/plans", { intent: "create", name: "Not allowed", includedImages: "20", durationDays: "30" }));
      assert.equal(result.init.status, 403);
      await assert.rejects(() => shopAction(args("/operator/shops/fixture", { intent: "customPlanActivate" }, ${JSON.stringify(shop.id)})), (error) => error instanceof Response && error.status === 403);
    } finally { await db.$disconnect(); }
  `;
  const child = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script],
    {
      env: {
        ...process.env,
        NODE_ENV: "development",
        DEMO_MODE: "true",
        SHOPIFY_APP_URL: "http://localhost:3019",
      },
      encoding: "utf8",
    },
  );
  assert.equal(child.status, 0, child.stdout + child.stderr);
  assert.equal(await db.customPlanAssignment.count(), 0);
  assert.equal(await db.customPlan.count(), 1);
});
