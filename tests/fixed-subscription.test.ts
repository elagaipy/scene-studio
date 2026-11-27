import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import {
  BillingConfigurationError,
  BillingUnavailableError,
  decodeActiveSubscription,
  recheckSubscriptionForOperator,
  subscriptionPatch,
  syncSubscriptionWithDetails,
  verifyBillingShopIdentity,
} from "../app/services/billing.server";
import { getPlan } from "../app/domain/plans";

const at = new Date("2026-10-15T12:00:00Z");
const start = new Date("2026-10-01T00:00:00Z");
const end = new Date("2026-10-31T00:00:00Z");
const handles = {
  trial: "trial",
  starter: "starter",
  growth: "growth",
  scale: "scale",
};
const snapshot = {
  planKey: "starter",
  billingModel: "fixed_extra_cost_v1",
  hasUsage: true,
  imageLimit: 1000,
  createdAt: start,
  periodStart: start,
  periodEnd: end,
};
function response(planKey = "starter", cycleStart = start, cycleEnd = end) {
  const plan = getPlan(planKey);
  return {
    data: {
      activeSubscription: {
        billingPeriod: "EVERY_30_DAYS",
        cancelAtEndOfCycle: false,
        trialEndsAt: null,
        currentBillingCycle: {
          startTime: cycleStart.toISOString(),
          endTime: cycleEnd.toISOString(),
        },
        items: [
          {
            handle: planKey,
            price: {
              __typename: "FlatRatePrice",
              active: false,
              currency: "USD",
              amount: (plan.monthlyCents / 100).toFixed(2),
            },
          },
          ...(planKey === "trial"
            ? []
            : [
                {
                  handle: "extra_image_cost",
                  price: {
                    __typename: "TieredPrice",
                    active: false,
                    currency: "USD",
                    tiersMode: "GRADUATED",
                    tiers: [
                      {
                        upTo: null as number | null,
                        amount: "0.00",
                        amountPerUnit: "1.00",
                      },
                    ],
                  },
                },
              ]),
        ],
        pendingUpdate: null,
      },
    },
  };
}
function patch(raw = response(), current = snapshot) {
  return subscriptionPatch(decodeActiveSubscription(raw), current, handles, at);
}
let temporary: string;
let db: (typeof import("../app/db.server"))["default"];
before(async () => {
  await mkdir(resolve("work"), { recursive: true });
  temporary = await mkdtemp(join(resolve("work"), "fixed-subscription-"));
  const file = join(temporary, "test.sqlite");
  await writeFile(file, "");
  process.env.DATABASE_URL = `file:${file.replaceAll("\\", "/")}`;
  process.env.NODE_ENV = "test";
  process.env.DEMO_MODE = "false";
  process.env.SHOPIFY_PARTNER_ORG_ID = "123";
  process.env.SHOPIFY_PARTNER_APP_ID = "gid://shopify/App/456";
  process.env.SHOPIFY_PARTNER_ACCESS_TOKEN = "fixture-token-not-a-credential";
  const migrate = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(migrate.status, 0, migrate.stdout + migrate.stderr);
  db = (await import("../app/db.server")).default;
});
beforeEach(async () => {
  process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED = "true";
  process.env.SHOPIFY_NO_CHARGE_TESTING = "false";
  process.env.NODE_ENV = "test";
  await db.shop.deleteMany();
});
after(async () => {
  await db?.$disconnect();
  if (temporary) {
    assert.ok(resolve(temporary).startsWith(resolve("work") + sep));
    await rm(temporary, { recursive: true, force: true });
  }
});

test("fixed charge meter requires explicit activation and exact price semantics", () => {
  assert.equal(patch().billingModel, "fixed_extra_cost_v1");
  delete process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED;
  assert.throws(() => patch(), BillingConfigurationError);
  process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED = "true";
  for (const change of [
    (r: ReturnType<typeof response>) => {
      r.data.activeSubscription.items[1].price.currency = "EUR";
    },
    (r: ReturnType<typeof response>) => {
      r.data.activeSubscription.items[1].price.tiers![0].amountPerUnit = "0.99";
    },
    (r: ReturnType<typeof response>) => {
      r.data.activeSubscription.items[1].price.tiers![0].amount = "1.00";
    },
    (r: ReturnType<typeof response>) => {
      r.data.activeSubscription.items[1].price.tiers![0].upTo = 100;
    },
    (r: ReturnType<typeof response>) => {
      r.data.activeSubscription.items[1].price.tiersMode = "UNRECOGNIZED";
    },
    (r: ReturnType<typeof response>) => {
      r.data.activeSubscription.items.push(r.data.activeSubscription.items[1]);
    },
    (r: ReturnType<typeof response>) => {
      r.data.activeSubscription.items[0].price.amount = "0.00";
    },
  ]) {
    const raw = response();
    change(raw);
    assert.throws(() => patch(raw), BillingConfigurationError);
  }
  const volume = response();
  volume.data.activeSubscription.items[1].price.tiersMode = "VOLUME";
  assert.equal(patch(volume).billingModel, "fixed_extra_cost_v1");
});

test("fixed-to-fixed upgrades and downgrades remain self-service with prior usage", () => {
  for (const from of ["starter", "growth", "scale"]) {
    for (const to of ["starter", "growth", "scale"]) {
      const changed = patch(response(to), { ...snapshot, planKey: from });
      assert.equal(changed.planKey, to);
      assert.equal(changed.subscriptionStatus, "active");
      assert.equal(changed.billingModel, "fixed_extra_cost_v1");
      assert.deepEqual(changed.periodStart, start);
      assert.deepEqual(changed.periodEnd, end);
    }
  }
});

test("migration from legacy count usage stays held until an authoritative new cycle", () => {
  const legacy = { ...snapshot, billingModel: "graduated_images" };
  assert.equal(
    patch(response("growth"), legacy).subscriptionStatus,
    "reconciliation_required",
  );
  assert.equal(
    patch(response("starter"), legacy).subscriptionStatus,
    "reconciliation_required",
  );
  assert.equal(
    patch(response("growth"), { ...legacy, hasUsage: false })
      .subscriptionStatus,
    "active",
  );
  const next = response(
    "growth",
    new Date("2026-10-15T00:00:00Z"),
    new Date("2026-11-14T00:00:00Z"),
  );
  assert.equal(patch(next, legacy).subscriptionStatus, "active");
});

test("scheduled updates do not grant the pending plan and free Trial keeps its real cycle", () => {
  const raw = response();
  Object.assign(raw.data.activeSubscription, {
    pendingUpdate: {
      billingPeriod: "EVERY_30_DAYS",
      items: [{ handle: "trial" }],
    },
    cancelAtEndOfCycle: true,
  });
  assert.equal(patch(raw).planKey, "starter");
  const free = patch(response("trial"));
  assert.equal(free.planKey, "trial");
  assert.equal(free.subscriptionStatus, "trial");
  assert.equal(free.billingModel, "fixed_extra_cost_v1");
  assert.deepEqual(free.periodStart, start);
});

test("production environment flags alone never authorize zero-priced paid test contracts", () => {
  process.env.NODE_ENV = "production";
  process.env.SHOPIFY_NO_CHARGE_TESTING = "true";
  process.env.SHOPIFY_TEST_STORE_DOMAINS = "fixed-test.myshopify.com";
  const raw = response();
  raw.data.activeSubscription.items[0].price.amount = "0.00";
  raw.data.activeSubscription.items[1].price.tiers![0].amountPerUnit = "0.00";
  assert.throws(
    () =>
      subscriptionPatch(
        decodeActiveSubscription(raw),
        snapshot,
        handles,
        at,
        "fixed-test.myshopify.com",
      ),
    BillingConfigurationError,
  );
});

test("unverified zero-priced fixtures require an allowlisted nonproduction test store", () => {
  process.env.SHOPIFY_NO_CHARGE_TESTING = "true";
  process.env.SHOPIFY_TEST_STORE_DOMAINS = "fixed-test.myshopify.com";
  const raw = response();
  raw.data.activeSubscription.items[0].price.amount = "0.00";
  raw.data.activeSubscription.items[1].price.tiers![0].amountPerUnit = "0.00";
  const decoded = decodeActiveSubscription(raw);
  assert.equal(
    subscriptionPatch(
      decoded,
      snapshot,
      handles,
      at,
      "fixed-test.myshopify.com",
    ).billingModel,
    "fixed_extra_cost_v1",
  );
  assert.throws(
    () =>
      subscriptionPatch(decoded, snapshot, handles, at, "other.myshopify.com"),
    BillingConfigurationError,
  );
  assert.throws(
    () => subscriptionPatch(decoded, snapshot, handles, at),
    BillingConfigurationError,
  );
});

test("fixed-to-legacy changes with current-cycle usage keep reconciliation protection", () => {
  const raw = response("growth");
  const meter = raw.data.activeSubscription.items[1];
  meter.handle = "image_generated";
  meter.price.tiers = [
    { upTo: 400, amount: "0.00", amountPerUnit: "0.00" },
    { upTo: null, amount: "0.00", amountPerUnit: "0.15" },
  ];
  const result = patch(raw);
  assert.equal(result.planKey, "starter");
  assert.equal(result.subscriptionStatus, "reconciliation_required");
  assert.equal(result.billingModel, undefined);
});

test("a paid contract in its free trial grants only the trial allowance until its cycle begins", () => {
  const raw = response("scale");
  Object.assign(raw.data.activeSubscription, {
    currentBillingCycle: null,
    trialEndsAt: end.toISOString(),
  });
  const current = { ...snapshot, planKey: "trial" };
  const result = patch(raw, current);
  assert.equal(result.planKey, "trial");
  assert.equal(result.subscriptionStatus, "trial");
  assert.equal(result.billingModel, "fixed_extra_cost_v1");
  assert.deepEqual(result.periodStart, start);
  assert.deepEqual(result.periodEnd, end);
});

function deferred<T>() {
  let resolvePromise!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
}

async function overlappingRefreshFixture() {
  const now = new Date();
  const cycleStart = new Date(now.getTime() - 86400000);
  const cycleEnd = new Date(now.getTime() + 28 * 86400000);
  const shop = await db.shop.create({
    data: {
      domain: "fixed-test.myshopify.com",
      name: "Fixture",
      shopifyShopId: "gid://shopify/Shop/789",
      status: "active",
      planKey: "growth",
      billingModel: "fixed_extra_cost_v1",
      subscriptionStatus: "active",
      subscriptionSyncedAt: now,
      periodStart: cycleStart,
      periodEnd: cycleEnd,
      imageLimit: 400,
      updatedAt: new Date(now.getTime() - 1000),
    },
  });
  const oldStarted = deferred<void>();
  const oldResponse = deferred<Response>();
  const oldRefresh = recheckSubscriptionForOperator(
    shop.id,
    "fixture-operator",
    "Older concurrent verification",
    {
      fetcher: async () => {
        oldStarted.resolve();
        return oldResponse.promise;
      },
    },
  );
  await oldStarted.promise;
  const newer = await recheckSubscriptionForOperator(
    shop.id,
    "fixture-operator",
    "Newer concurrent verification",
    {
      fetcher: async () =>
        new Response(
          JSON.stringify(response("starter", cycleStart, cycleEnd)),
          {
            status: 200,
          },
        ),
    },
  );
  assert.equal(newer.shop.planKey, "starter");
  assert.equal(newer.shop.subscriptionStatus, "active");
  assert.equal(newer.shop.imageLimit, 100);
  return { shop, cycleStart, cycleEnd, oldResponse, oldRefresh, newer };
}

test("a delayed successful subscription response cannot overwrite a newer verified plan", async () => {
  const fixture = await overlappingRefreshFixture();
  const rejected = assert.rejects(
    fixture.oldRefresh,
    (error: unknown) =>
      error instanceof BillingUnavailableError &&
      error.message.includes("account changed during verification"),
  );
  fixture.oldResponse.resolve(
    new Response(
      JSON.stringify(response("scale", fixture.cycleStart, fixture.cycleEnd)),
      { status: 200 },
    ),
  );
  await rejected;
  assert.deepEqual(
    await db.shop.findUniqueOrThrow({ where: { id: fixture.shop.id } }),
    fixture.newer.shop,
  );
});

test("a delayed failed subscription response cannot invalidate a newer verified plan", async () => {
  const fixture = await overlappingRefreshFixture();
  const rejected = assert.rejects(fixture.oldRefresh, BillingUnavailableError);
  fixture.oldResponse.resolve(
    new Response("temporarily unavailable", { status: 503 }),
  );
  await rejected;
  assert.deepEqual(
    await db.shop.findUniqueOrThrow({ where: { id: fixture.shop.id } }),
    fixture.newer.shop,
  );
});

test("canonical same-cycle change preserves period counters, historical charges and pause", async () => {
  const now = new Date();
  const cycleStart = new Date(now.getTime() - 86400000);
  const cycleEnd = new Date(now.getTime() + 28 * 86400000);
  const shop = await db.shop.create({
    data: {
      domain: "fixed-test.myshopify.com",
      name: "Fixture",
      shopifyShopId: "gid://shopify/Shop/789",
      status: "paused",
      planKey: "starter",
      billingModel: "fixed_extra_cost_v1",
      subscriptionStatus: "active",
      subscriptionSyncedAt: now,
      periodStart: cycleStart,
      periodEnd: cycleEnd,
      widgetEnabled: true,
      imageLimit: 999,
      budgetCents: 1000,
      overageEnabled: true,
    },
  });
  const period = await db.usagePeriod.create({
    data: {
      shopId: shop.id,
      start: cycleStart,
      end: cycleEnd,
      billingModel: "fixed_extra_cost_v1",
      succeeded: 103,
      reserved: 2,
      estimatedCents: 100,
    },
  });
  const result = await recheckSubscriptionForOperator(
    shop.id,
    "fixture-operator",
    "Verify prospective transition",
    {
      fetcher: async () =>
        new Response(JSON.stringify(response("growth", cycleStart, cycleEnd)), {
          status: 200,
        }),
    },
  );
  assert.equal(result.outcome, "verified");
  assert.equal(result.shop.planKey, "growth");
  assert.equal(result.shop.status, "paused");
  assert.equal(result.shop.widgetEnabled, true);
  assert.equal(result.shop.budgetCents, 1000);
  assert.equal(result.shop.overageEnabled, true);
  assert.deepEqual(
    await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }),
    period,
  );
  const audit = await db.auditLog.findUniqueOrThrow({
    where: { id: result.auditId },
  });
  assert.equal(JSON.parse(audit.details).financialAdjustment, "none");
});

function noChargeResponse(
  planKey = "starter",
  cycleStart = start,
  cycleEnd = end,
) {
  const raw = response(planKey, cycleStart, cycleEnd);
  raw.data.activeSubscription.items[0].price.amount = "0.00";
  raw.data.activeSubscription.items[1].price.tiers![0].amountPerUnit = "0.00";
  return raw;
}
function billingIdentity(partnerDevelopment?: unknown) {
  return {
    data: {
      shop: {
        id: "gid://shopify/Shop/789",
        myshopifyDomain: "fixed-test.myshopify.com",
        ...(partnerDevelopment === undefined
          ? {}
          : { plan: { partnerDevelopment } }),
      },
    },
  };
}
const identityGraphql = async () =>
  new Response(JSON.stringify(billingIdentity()), { status: 200 });

test("production accepts canonical no-charge contracts with matching authenticated shop identity", async () => {
  process.env.NODE_ENV = "production";
  const verified = await verifyBillingShopIdentity(
    "gid://shopify/Shop/789",
    "fixed-test.myshopify.com",
    identityGraphql,
  );
  for (const planKey of ["starter", "growth", "scale"]) {
    const raw = noChargeResponse(planKey);
    raw.data.activeSubscription.items[1].price.tiersMode = "VOLUME";
    const result = subscriptionPatch(
      decodeActiveSubscription(raw),
      snapshot,
      handles,
      at,
      "fixed-test.myshopify.com",
      verified,
    );
    assert.equal(result.planKey, planKey);
    assert.equal(result.subscriptionStatus, "active");
    assert.equal(result.billingModel, "fixed_extra_cost_v1");
  }
  assert.throws(
    () =>
      subscriptionPatch(
        decodeActiveSubscription(noChargeResponse()),
        snapshot,
        handles,
        at,
        "unverified.myshopify.com",
        verified,
      ),
    BillingConfigurationError,
  );
  // A regular priced contract remains valid with matching billing identity.
  assert.equal(
    subscriptionPatch(
      decodeActiveSubscription(response()),
      snapshot,
      handles,
      at,
      "fixed-test.myshopify.com",
      verified,
    ).subscriptionStatus,
    "active",
  );
});

test("verified identity never accepts mixed recurring and usage prices or unexpected meter semantics", async () => {
  process.env.NODE_ENV = "production";
  const verified = await verifyBillingShopIdentity(
    "gid://shopify/Shop/789",
    "fixed-test.myshopify.com",
    identityGraphql,
  );
  for (const change of [
    (raw: ReturnType<typeof response>) => {
      raw.data.activeSubscription.items[0].price.amount = "19.00";
    },
    (raw: ReturnType<typeof response>) => {
      raw.data.activeSubscription.items[1].price.tiers![0].amountPerUnit =
        "1.00";
    },
    (raw: ReturnType<typeof response>) => {
      raw.data.activeSubscription.items[0].price.amount = "18.00";
      raw.data.activeSubscription.items[1].price.tiers![0].amountPerUnit =
        "1.00";
    },
    (raw: ReturnType<typeof response>) => {
      raw.data.activeSubscription.items[0].price.amount = "19.00";
      raw.data.activeSubscription.items[1].price.tiers![0].amountPerUnit =
        "0.50";
    },
    (raw: ReturnType<typeof response>) => {
      raw.data.activeSubscription.items[1].price.currency = "EUR";
    },
    (raw: ReturnType<typeof response>) => {
      raw.data.activeSubscription.items[1].price.tiers![0].upTo = 100;
    },
    (raw: ReturnType<typeof response>) => {
      raw.data.activeSubscription.items.push(
        raw.data.activeSubscription.items[1],
      );
    },
  ]) {
    const raw = noChargeResponse();
    change(raw);
    assert.throws(
      () =>
        subscriptionPatch(
          decodeActiveSubscription(raw),
          snapshot,
          handles,
          at,
          "fixed-test.myshopify.com",
          verified,
        ),
      BillingConfigurationError,
    );
  }
});

test("billing identity fails closed on identity mismatches, GraphQL errors and unavailable transport", async () => {
  for (const body of [
    {
      data: {
        shop: {
          ...billingIdentity().data.shop,
          id: "gid://shopify/Shop/999",
        },
      },
    },
    {
      data: {
        shop: {
          ...billingIdentity().data.shop,
          myshopifyDomain: "other.myshopify.com",
        },
      },
    },
    { ...billingIdentity(), errors: [{ message: "Denied" }] },
    { ...billingIdentity(), errors: {} },
    { data: { shop: null } },
  ]) {
    await assert.rejects(
      verifyBillingShopIdentity(
        "gid://shopify/Shop/789",
        "fixed-test.myshopify.com",
        async () => new Response(JSON.stringify(body), { status: 200 }),
      ),
      BillingUnavailableError,
    );
  }
  for (const graphql of [
    async () => new Response("unavailable", { status: 503 }),
    async () => {
      throw new Error("Network error");
    },
    async () =>
      new Response(JSON.stringify(billingIdentity()), { status: 401 }),
  ]) {
    await assert.rejects(
      verifyBillingShopIdentity(
        "gid://shopify/Shop/789",
        "fixed-test.myshopify.com",
        graphql,
      ),
      BillingUnavailableError,
    );
  }
});

test("fresh Partner terms govern the transition from no-charge testing to ordinary merchant billing", async () => {
  process.env.NODE_ENV = "production";
  const { shop, cycleStart, cycleEnd } = await displayContractFixture();
  let contractReads = 0;
  let identityReads = 0;
  const options = {
    fetcher: async () => {
      contractReads++;
      return new Response(
        JSON.stringify(
          contractReads === 1
            ? noChargeResponse("growth", cycleStart, cycleEnd)
            : response("scale", cycleStart, cycleEnd),
        ),
        { status: 200 },
      );
    },
    identityGraphql: async () => {
      identityReads++;
      return new Response(JSON.stringify(billingIdentity(false)), {
        status: 200,
      });
    },
  };
  const noCharge = await syncSubscriptionWithDetails(
    shop.id,
    shop.domain,
    options,
  );
  assert.equal(noCharge.shop.planKey, "growth");
  assert.equal(noCharge.shop.subscriptionStatus, "active");
  assert.equal(noCharge.subscription?.selectedPlanKey, "growth");
  const paid = await syncSubscriptionWithDetails(shop.id, shop.domain, options);
  assert.equal(paid.shop.planKey, "scale");
  assert.equal(paid.shop.subscriptionStatus, "active");
  assert.equal(paid.subscription?.selectedPlanKey, "scale");
  assert.equal(contractReads, 2);
  assert.equal(identityReads, 1);
});

test("production refresh accepts Shopify review contracts with false or absent development classification", async () => {
  process.env.NODE_ENV = "production";
  const { shop, cycleStart, cycleEnd } = await displayContractFixture();
  for (const classification of [false, undefined]) {
    for (const planKey of ["starter", "growth", "scale"]) {
      const result = await syncSubscriptionWithDetails(shop.id, shop.domain, {
        fetcher: fixtureResponse(
          noChargeResponse(planKey, cycleStart, cycleEnd),
        ),
        identityGraphql: async (query) => {
          assert.doesNotMatch(query, /partnerDevelopment|plan\s*\{/);
          return new Response(JSON.stringify(billingIdentity(classification)), {
            status: 200,
          });
        },
      });
      assert.equal(result.shop.planKey, planKey);
      assert.equal(result.shop.subscriptionStatus, "active");
      assert.equal(result.subscription?.selectedPlanKey, planKey);
      assert.equal(result.shop.imageLimit, getPlan(planKey).includedImages);
    }
  }
});

test("a no-charge contract never reuses previously verified identity after a mismatch", async () => {
  process.env.NODE_ENV = "production";
  const { shop, cycleStart, cycleEnd } = await displayContractFixture();
  let identityReads = 0;
  const options = {
    fetcher: fixtureResponse(noChargeResponse("growth", cycleStart, cycleEnd)),
    identityGraphql: async () => {
      identityReads++;
      const body = billingIdentity(false);
      if (identityReads > 1) body.data.shop.id = "gid://shopify/Shop/999";
      return new Response(JSON.stringify(body), { status: 200 });
    },
  };
  assert.equal(
    (await syncSubscriptionWithDetails(shop.id, shop.domain, options)).shop
      .planKey,
    "growth",
  );
  await assert.rejects(
    syncSubscriptionWithDetails(shop.id, shop.domain, options),
    BillingUnavailableError,
  );
  const invalidated = await db.shop.findUniqueOrThrow({
    where: { id: shop.id },
  });
  assert.equal(identityReads, 2);
  assert.equal(invalidated.subscriptionStatus, "unknown");
  assert.equal(invalidated.subscriptionSyncedAt, null);
});

test("ordinary paid refresh does not request the no-charge identity check", async () => {
  process.env.NODE_ENV = "production";
  const now = new Date();
  const cycleStart = new Date(now.getTime() - 86400000);
  const cycleEnd = new Date(now.getTime() + 28 * 86400000);
  const shop = await db.shop.create({
    data: {
      domain: "fixed-test.myshopify.com",
      name: "Fixture",
      shopifyShopId: "gid://shopify/Shop/789",
      status: "active",
      planKey: "starter",
      billingModel: "fixed_extra_cost_v1",
      subscriptionStatus: "unknown",
      periodStart: cycleStart,
      periodEnd: cycleEnd,
    },
  });
  let identityReads = 0;
  const verified = await recheckSubscriptionForOperator(
    shop.id,
    "fixture-operator",
    "Verify regular paid subscription",
    {
      fetcher: async () =>
        new Response(JSON.stringify(response("growth", cycleStart, cycleEnd)), {
          status: 200,
        }),
      identityGraphql: async () => {
        identityReads++;
        throw new Error("Must not request no-charge identity check");
      },
    },
  );
  assert.equal(verified.outcome, "verified");
  assert.equal(verified.shop.planKey, "growth");
  assert.equal(identityReads, 0);
});

async function displayContractFixture() {
  const cycleStart = new Date(Date.now() - 86400000);
  const cycleEnd = new Date(Date.now() + 28 * 86400000);
  const shop = await db.shop.create({
    data: {
      domain: "fixed-test.myshopify.com",
      name: "Contract display fixture",
      shopifyShopId: "gid://shopify/Shop/789",
      status: "active",
      planKey: "starter",
      billingModel: "fixed_extra_cost_v1",
      subscriptionStatus: "active",
      subscriptionSyncedAt: new Date(),
      periodStart: cycleStart,
      periodEnd: cycleEnd,
      imageLimit: 100,
      widgetEnabled: true,
    },
  });
  return { shop, cycleStart, cycleEnd };
}
function fixtureResponse(body: unknown) {
  return async () => new Response(JSON.stringify(body), { status: 200 });
}

test("the refreshed paid plan and display details come from the same committed contract", async () => {
  const { shop, cycleStart, cycleEnd } = await displayContractFixture();
  const result = await syncSubscriptionWithDetails(shop.id, shop.domain, {
    fetcher: fixtureResponse(response("growth", cycleStart, cycleEnd)),
  });
  assert.equal(result.shop.planKey, "growth");
  assert.equal(result.shop.imageLimit, 400);
  assert.equal(result.subscription?.selectedPlanKey, "growth");
  assert.equal(result.subscription?.trialEndsAt, null);
  assert.deepEqual(result.subscription?.currentBillingCycle, {
    startTime: cycleStart.toISOString(),
    endTime: cycleEnd.toISOString(),
  });
  assert.deepEqual(
    result.shop,
    await db.shop.findUniqueOrThrow({ where: { id: shop.id } }),
  );
});

test("paid-plan free trials display the selected plan without increasing the ten-image entitlement", async () => {
  const { shop, cycleStart, cycleEnd } = await displayContractFixture();
  const raw = response("scale", cycleStart, cycleEnd);
  Object.assign(raw.data.activeSubscription, {
    currentBillingCycle: null,
    trialEndsAt: cycleEnd.toISOString(),
    pendingUpdate: {
      billingPeriod: "EVERY_30_DAYS",
      items: [{ handle: "growth" }],
    },
  });
  const result = await syncSubscriptionWithDetails(shop.id, shop.domain, {
    fetcher: fixtureResponse(raw),
  });
  assert.equal(result.shop.planKey, "trial");
  assert.equal(result.shop.imageLimit, 10);
  assert.equal(result.shop.subscriptionStatus, "trial");
  assert.equal(result.subscription?.selectedPlanKey, "scale");
  assert.equal(result.subscription?.trialEndsAt, cycleEnd.toISOString());
  assert.equal(result.subscription?.currentBillingCycle, null);
  assert.equal(result.subscription?.scheduledPlanKey, "growth");
  assert.equal(result.subscription?.scheduledEffectiveAt, null);
});

test("scheduled plans and cancellation are visible without granting the future plan early", async () => {
  const { shop, cycleStart, cycleEnd } = await displayContractFixture();
  const raw = response("growth", cycleStart, cycleEnd);
  Object.assign(raw.data.activeSubscription, {
    cancelAtEndOfCycle: true,
    pendingUpdate: {
      billingPeriod: "EVERY_30_DAYS",
      items: [{ handle: "trial" }],
    },
  });
  const result = await syncSubscriptionWithDetails(shop.id, shop.domain, {
    fetcher: fixtureResponse(raw),
  });
  assert.equal(result.shop.planKey, "growth");
  assert.equal(result.shop.imageLimit, 400);
  assert.equal(result.subscription?.selectedPlanKey, "growth");
  assert.equal(result.subscription?.scheduledPlanKey, "trial");
  assert.equal(
    result.subscription?.scheduledEffectiveAt,
    cycleEnd.toISOString(),
  );
  assert.equal(result.subscription?.cancelAtEndOfCycle, true);
});

test("unrecognized or ambiguous future plan handles never label or grant a known plan", async () => {
  const { shop, cycleStart, cycleEnd } = await displayContractFixture();
  for (const pending of [
    { billingPeriod: "EVERY_30_DAYS", items: [{ handle: "unknown" }] },
    {
      billingPeriod: "EVERY_30_DAYS",
      items: [{ handle: "starter" }, { handle: "scale" }],
    },
    {
      billingPeriod: "EVERY_30_DAYS",
      items: [{ handle: "scale" }, { handle: "scale" }],
    },
    { billingPeriod: "ANNUAL", items: [{ handle: "scale" }] },
  ]) {
    const raw = response("growth", cycleStart, cycleEnd);
    Object.assign(raw.data.activeSubscription, { pendingUpdate: pending });
    const result = await syncSubscriptionWithDetails(shop.id, shop.domain, {
      fetcher: fixtureResponse(raw),
    });
    assert.equal(result.shop.planKey, "growth");
    assert.equal(result.subscription?.selectedPlanKey, "growth");
    assert.equal(result.subscription?.scheduledPlanKey, null);
    assert.equal(result.subscription?.scheduledEffectiveAt, null);
  }
});

test("malformed pending contract details fail closed instead of producing a misleading label", () => {
  for (const pending of [
    [],
    { items: [] },
    { billingPeriod: "EVERY_30_DAYS", items: [null] },
    { billingPeriod: "EVERY_30_DAYS", items: [{ handle: 42 }] },
  ]) {
    const raw = response();
    Object.assign(raw.data.activeSubscription, { pendingUpdate: pending });
    assert.throws(() => decodeActiveSubscription(raw), BillingUnavailableError);
  }
});

test("no Shopify contract preserves the widget preference but blocks paid access and keeps custom allowances usable", async () => {
  const { shop, cycleStart, cycleEnd } = await displayContractFixture();
  const result = await syncSubscriptionWithDetails(shop.id, shop.domain, {
    fetcher: fixtureResponse({ data: { activeSubscription: null } }),
  });
  assert.equal(result.shop.widgetEnabled, true);
  assert.equal(result.shop.subscriptionStatus, "cancelled");
  assert.equal(result.subscription, null);
  const core = await import("../app/services/core.server");
  const request = {
    idempotencyKey: "cancelled-contract",
    prompt: "Style a table with the selected plates.",
    style: "minimal",
    inputJson: JSON.stringify({ consent: true, widthCm: 120, products: [] }),
  };
  await assert.rejects(
    core.reserveGeneration(shop.id, request),
    (error: unknown) =>
      error instanceof core.AppError &&
      error.code === "SUBSCRIPTION_UNVERIFIED",
  );
  assert.equal(await db.generationJob.count(), 0);
  const plan = await db.customPlan.create({
    data: {
      name: "Free allowance",
      description: "Fixture",
      includedImages: 10,
      durationDays: 30,
    },
  });
  const assignment = await db.customPlanAssignment.create({
    data: {
      shopId: shop.id,
      planId: plan.id,
      name: plan.name,
      includedImages: 10,
      durationDays: 30,
      startsAt: cycleStart,
      endsAt: cycleEnd,
      reason: "Fixture",
      actor: "fixture",
      requestKey: "fixture-free-allowance",
    },
  });
  const complimentary = await core.reserveGeneration(shop.id, {
    ...request,
    idempotencyKey: "free-allowance",
  });
  assert.equal(complimentary.customPlanAssignmentId, assignment.id);
  assert.equal(complimentary.reservedCents, 0);
  assert.equal(await db.billingOutbox.count(), 0);
});

test("a stale verification cannot return old display details after a newer plan commits", async () => {
  const { shop, cycleStart, cycleEnd } = await displayContractFixture();
  const oldStarted = deferred<void>();
  const oldResponse = deferred<Response>();
  const older = syncSubscriptionWithDetails(shop.id, shop.domain, {
    fetcher: async () => {
      oldStarted.resolve();
      return oldResponse.promise;
    },
  });
  await oldStarted.promise;
  const newer = await syncSubscriptionWithDetails(shop.id, shop.domain, {
    fetcher: fixtureResponse(response("growth", cycleStart, cycleEnd)),
  });
  const rejected = assert.rejects(older, BillingUnavailableError);
  oldResponse.resolve(
    new Response(JSON.stringify(response("scale", cycleStart, cycleEnd)), {
      status: 200,
    }),
  );
  await rejected;
  assert.equal(newer.shop.planKey, "growth");
  assert.equal(newer.subscription?.selectedPlanKey, "growth");
  assert.deepEqual(
    newer.shop,
    await db.shop.findUniqueOrThrow({ where: { id: shop.id } }),
  );
});

test("a paid plan refresh preserves an active custom allowance's safety limit and usage", async () => {
  const { shop, cycleStart, cycleEnd } = await displayContractFixture();
  await db.shop.update({
    where: { id: shop.id },
    data: { imageLimit: 37, budgetCents: 1234, overageEnabled: true },
  });
  const plan = await db.customPlan.create({
    data: {
      name: "Custom launch allowance",
      description: "Fixture",
      includedImages: 50,
      durationDays: 30,
    },
  });
  const customStart = new Date(cycleStart.getTime() + 1000);
  const assignment = await db.customPlanAssignment.create({
    data: {
      shopId: shop.id,
      planId: plan.id,
      name: plan.name,
      includedImages: 50,
      durationDays: 30,
      startsAt: customStart,
      endsAt: cycleEnd,
      reason: "Fixture",
      actor: "fixture",
      requestKey: "fixture-preserved-limit",
    },
  });
  const period = await db.usagePeriod.create({
    data: {
      shopId: shop.id,
      start: customStart,
      end: cycleEnd,
      entitlementSource: "complimentary",
      succeeded: 3,
      reserved: 1,
    },
  });
  const result = await syncSubscriptionWithDetails(shop.id, shop.domain, {
    fetcher: fixtureResponse(response("growth", cycleStart, cycleEnd)),
  });
  assert.equal(result.shop.planKey, "growth");
  assert.equal(result.subscription?.selectedPlanKey, "growth");
  assert.equal(result.shop.imageLimit, 37);
  assert.equal(result.shop.budgetCents, 1234);
  assert.equal(result.shop.overageEnabled, true);
  assert.equal(result.shop.widgetEnabled, true);
  assert.deepEqual(
    await db.customPlanAssignment.findUniqueOrThrow({
      where: { id: assignment.id },
    }),
    assignment,
  );
  assert.deepEqual(
    await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }),
    period,
  );

  await db.customPlanAssignment.update({
    where: { id: assignment.id },
    data: { status: "revoked" },
  });
  const afterRevocation = await syncSubscriptionWithDetails(
    shop.id,
    shop.domain,
    {
      fetcher: fixtureResponse(response("scale", cycleStart, cycleEnd)),
    },
  );
  assert.equal(afterRevocation.shop.imageLimit, 1500);
  assert.equal(afterRevocation.shop.budgetCents, 1234);
  assert.deepEqual(
    await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } }),
    period,
  );
});
