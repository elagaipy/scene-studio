import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { pricingUrl } from "../app/services/billing.server";
import {
  loadPlansBilling,
  planStatusPresentation,
} from "../app/services/plans-page.server";

const shop = { id: "test-shop", domain: "test-shop.myshopify.com" };
const trial = { key: "trial", name: "Trial" };
const originalPricingEnabled = process.env.SHOPIFY_PRICING_ENABLED;
beforeEach(() => {
  process.env.SHOPIFY_PRICING_ENABLED = "true";
});
afterEach(() => {
  if (originalPricingEnabled === undefined)
    delete process.env.SHOPIFY_PRICING_ENABLED;
  else process.env.SHOPIFY_PRICING_ENABLED = originalPricingEnabled;
});

test("Shopify plan selection stays closed until pricing is explicitly configured", async () => {
  for (const enabled of [undefined, "false", "TRUE", "1", ""]) {
    if (enabled === undefined) delete process.env.SHOPIFY_PRICING_ENABLED;
    else process.env.SHOPIFY_PRICING_ENABLED = enabled;
    let checked = false;
    const result = await loadPlansBilling(shop, false, {
      pricingUrl: () => {
        throw new Error("Do not construct a link before plans are ready");
      },
      syncSubscription: async () => {
        checked = true;
        return { subscriptionStatus: "cancelled" };
      },
    });
    assert.equal(checked, true);
    assert.equal(result.billingUrl, null);
    assert.match(result.billingMessage || "", /pricing setup is in progress/);
    assert.equal(result.subscriptionState, "cancelled");
    assert.equal(
      planStatusPresentation(result.subscriptionState, trial).currentPlanKey,
      null,
    );
    assert.equal(
      planStatusPresentation(
        result.subscriptionState,
        trial,
        Boolean(result.billingUrl),
      ).badge,
      "Awaiting setup",
    );
  }
});

test("a failed subscription check preserves configured Shopify navigation without claiming entitlement", async () => {
  const originalHandle = process.env.SHOPIFY_APP_HANDLE;
  process.env.SHOPIFY_APP_HANDLE = "scene-studio";
  let checked = 0;
  try {
    const result = await loadPlansBilling(shop, false, {
      pricingUrl,
      syncSubscription: async (id, domain) => {
        assert.equal(id, shop.id);
        assert.equal(domain, shop.domain);
        checked++;
        throw new Error(
          "Private billing configuration must not reach the page",
        );
      },
    });
    assert.equal(checked, 1);
    assert.equal(
      result.billingUrl,
      "https://admin.shopify.com/store/test-shop/charges/scene-studio/pricing_plans",
    );
    assert.equal(result.subscriptionState, "unverified");
    assert.match(result.billingMessage || "", /generation remains paused/);
    assert.doesNotMatch(
      result.billingMessage || "",
      /Private billing configuration/,
    );
    assert.equal(
      planStatusPresentation(result.subscriptionState, trial).currentPlanKey,
      null,
    );
  } finally {
    if (originalHandle === undefined) delete process.env.SHOPIFY_APP_HANDLE;
    else process.env.SHOPIFY_APP_HANDLE = originalHandle;
  }
});

test("missing and invalid app handles never create a plan-selection link, but still verify entitlement", async () => {
  const originalHandle = process.env.SHOPIFY_APP_HANDLE;
  try {
    for (const handle of [
      undefined,
      "",
      "../other-app",
      "https://example.com",
    ]) {
      if (handle === undefined) delete process.env.SHOPIFY_APP_HANDLE;
      else process.env.SHOPIFY_APP_HANDLE = handle;
      let checked = false;
      const result = await loadPlansBilling(shop, false, {
        pricingUrl,
        syncSubscription: async () => {
          checked = true;
          return { subscriptionStatus: "active" };
        },
      });
      assert.equal(checked, true);
      assert.equal(result.billingUrl, null);
      assert.match(
        result.billingMessage || "",
        /not been configured correctly/,
      );
      assert.equal(result.subscriptionState, "verified");
    }
  } finally {
    if (originalHandle === undefined) delete process.env.SHOPIFY_APP_HANDLE;
    else process.env.SHOPIFY_APP_HANDLE = originalHandle;
  }
});

test("cancelled, unknown and held subscriptions never mark the stored Trial as current", async () => {
  for (const subscriptionStatus of [
    "cancelled",
    "unknown",
    "reconciliation_required",
  ]) {
    const result = await loadPlansBilling(shop, false, {
      pricingUrl: () =>
        "https://admin.shopify.com/store/test-shop/charges/scene-studio/pricing_plans",
      syncSubscription: async () => ({ subscriptionStatus }),
    });
    const presentation = planStatusPresentation(
      result.subscriptionState,
      trial,
    );
    assert.equal(presentation.currentPlanKey, null);
    assert.notEqual(presentation.heading, "Trial");
    assert.notEqual(presentation.badge, "Current plan");
    assert.ok(presentation.detail);
  }
});

test("a successful retry restores current-plan presentation only after Shopify verification", async () => {
  let healthy = false;
  const dependencies = {
    pricingUrl: () =>
      "https://admin.shopify.com/store/test-shop/charges/scene-studio/pricing_plans",
    syncSubscription: async () => {
      if (!healthy) throw new Error("Unavailable");
      return { subscriptionStatus: "active" };
    },
  };
  const failed = await loadPlansBilling(shop, false, dependencies);
  assert.equal(
    planStatusPresentation(failed.subscriptionState, trial).currentPlanKey,
    null,
  );
  healthy = true;
  const recovered = await loadPlansBilling(shop, false, dependencies);
  assert.equal(recovered.billingMessage, undefined);
  const growth = { key: "growth", name: "Growth" };
  assert.equal(
    planStatusPresentation(recovered.subscriptionState, growth).currentPlanKey,
    "growth",
  );
});

test("local plan preview does not contact Shopify or imply approved billing", async () => {
  const unexpected = () => {
    throw new Error("Shopify must not be contacted");
  };
  const result = await loadPlansBilling(shop, true, {
    pricingUrl: unexpected,
    syncSubscription: unexpected,
  });
  assert.equal(result.billingUrl, null);
  assert.equal(result.billingMessage, undefined);
  assert.equal(
    planStatusPresentation(result.subscriptionState, trial).badge,
    "Preview plan",
  );
});

test("an operator allowance remains available while Shopify pricing is pending", async () => {
  process.env.SHOPIFY_PRICING_ENABLED = "false";
  const result = await loadPlansBilling(
    shop,
    false,
    {
      pricingUrl: () => {
        throw new Error("Pricing is not configured");
      },
      syncSubscription: async () => {
        throw new Error(
          "Complimentary access must not require Shopify billing",
        );
      },
    },
    true,
  );
  assert.equal(result.subscriptionState, "complimentary");
  assert.equal(result.billingUrl, null);
  assert.doesNotMatch(result.billingMessage ?? "", /generation remains paused/);
  assert.deepEqual(
    planStatusPresentation(result.subscriptionState, {
      key: "custom:example",
      name: "Launch partner",
    }),
    {
      currentPlanKey: "custom:example",
      heading: "Launch partner",
      badge: "Free custom allowance",
      detail: null,
    },
  );
});

test("a complimentary allowance keeps configured Shopify management available without granting a paid plan", async () => {
  const result = await loadPlansBilling(
    shop,
    false,
    {
      pricingUrl: () =>
        "https://admin.shopify.com/store/test-shop/charges/scene-studio/pricing_plans",
      syncSubscription: async () => {
        throw new Error("Must not request billing for a free allowance");
      },
    },
    true,
  );
  assert.equal(result.subscriptionState, "complimentary");
  assert.ok(result.billingUrl);
  assert.equal(result.billingMessage, undefined);
});
