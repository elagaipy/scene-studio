import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  pricingUrl,
  type VerifiedSubscriptionDetails,
} from "../app/services/billing.server";
import {
  loadPlansBilling,
  planStatusPresentation,
} from "../app/services/plans-page.server";

const shop = { id: "test-shop", domain: "test-shop.myshopify.com" };
const trial = { key: "trial", name: "Trial" };
function checkedSubscription(
  subscriptionStatus: string,
  selectedPlanKey = "growth",
): {
  shop: { subscriptionStatus: string };
  subscription: VerifiedSubscriptionDetails | null;
} {
  return {
    shop: { subscriptionStatus },
    subscription: ["active", "trial", "reconciliation_required"].includes(
      subscriptionStatus,
    )
      ? {
          selectedPlanKey,
          trialEndsAt: null,
          currentBillingCycle: {
            startTime: "2026-11-01T00:00:00.000Z",
            endTime: "2026-12-01T00:00:00.000Z",
          },
          cancelAtEndOfCycle: false,
          scheduledPlanKey: null,
          scheduledEffectiveAt: null,
        }
      : null,
  };
}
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
      syncSubscriptionWithDetails: async () => {
        checked = true;
        return checkedSubscription("cancelled");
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
      syncSubscriptionWithDetails: async (id, domain) => {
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
        syncSubscriptionWithDetails: async () => {
          checked = true;
          return checkedSubscription("active");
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
      syncSubscriptionWithDetails: async () =>
        checkedSubscription(subscriptionStatus),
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
    syncSubscriptionWithDetails: async () => {
      if (!healthy) throw new Error("Unavailable");
      return checkedSubscription("active");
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
    syncSubscriptionWithDetails: unexpected,
  });
  assert.equal(result.billingUrl, null);
  assert.equal(result.billingMessage, undefined);
  assert.equal(
    planStatusPresentation(result.subscriptionState, trial).badge,
    "Preview plan",
  );
});

test("an operator allowance remains available when Shopify billing verification fails", async () => {
  process.env.SHOPIFY_PRICING_ENABLED = "false";
  let checks = 0;
  const result = await loadPlansBilling(
    shop,
    false,
    {
      pricingUrl: () => {
        throw new Error("Pricing is not configured");
      },
      syncSubscriptionWithDetails: async () => {
        checks++;
        throw new Error("Private Partner response must not reach the page");
      },
    },
    true,
  );
  assert.equal(checks, 1);
  assert.equal(result.subscriptionState, "unverified");
  assert.equal(result.effectiveAccessComplimentary, true);
  assert.equal(result.subscription, null);
  assert.equal(result.billingUrl, null);
  assert.match(
    result.billingMessage ?? "",
    /free custom allowance remains available/,
  );
  assert.doesNotMatch(
    result.billingMessage ?? "",
    /generation remains paused|Private Partner/,
  );
});

test("a complimentary allowance still refreshes and exposes the actual Shopify contract", async () => {
  let checks = 0;
  const verified = checkedSubscription("active", "scale");
  const result = await loadPlansBilling(
    shop,
    false,
    {
      pricingUrl: () =>
        "https://admin.shopify.com/store/test-shop/charges/scene-studio/pricing_plans",
      syncSubscriptionWithDetails: async () => {
        checks++;
        return verified;
      },
    },
    true,
  );
  assert.equal(checks, 1);
  assert.equal(result.effectiveAccessComplimentary, true);
  assert.equal(result.subscriptionState, "verified");
  assert.deepEqual(result.subscription, verified.subscription);
  assert.equal(result.subscription?.selectedPlanKey, "scale");
  assert.ok(result.billingUrl);
  assert.equal(result.billingMessage, undefined);
});

test("a free allowance and no Shopify contract remain distinct and do not claim paid access", async () => {
  const result = await loadPlansBilling(
    shop,
    false,
    {
      pricingUrl: () =>
        "https://admin.shopify.com/store/test-shop/charges/scene-studio/pricing_plans",
      syncSubscriptionWithDetails: async () => checkedSubscription("cancelled"),
    },
    true,
  );
  assert.equal(result.effectiveAccessComplimentary, true);
  assert.equal(result.subscriptionState, "cancelled");
  assert.equal(result.subscription, null);
  assert.equal(result.billingMessage, undefined);
});

test("the selected paid contract survives a separate ten-image trial entitlement", async () => {
  const verified = checkedSubscription("trial", "starter");
  verified.subscription = {
    ...verified.subscription!,
    trialEndsAt: "2026-12-05T00:00:00.000Z",
    currentBillingCycle: null,
  };
  const result = await loadPlansBilling(shop, false, {
    pricingUrl: () =>
      "https://admin.shopify.com/store/test-shop/charges/scene-studio/pricing_plans",
    syncSubscriptionWithDetails: async () => verified,
  });
  assert.equal(result.subscriptionState, "verified");
  assert.equal(result.subscription?.selectedPlanKey, "starter");
  assert.equal(result.subscription?.trialEndsAt, "2026-12-05T00:00:00.000Z");
  assert.equal(result.effectiveAccessComplimentary, false);
});
