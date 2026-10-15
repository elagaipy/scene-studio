import { pricingUrl, syncSubscription } from "./billing.server";

type PlanAccount = { id: string; domain: string };
type BillingDependencies = {
  pricingUrl: typeof pricingUrl;
  syncSubscription: (
    shopId: string,
    domain: string,
  ) => Promise<{ subscriptionStatus: string }>;
};

export type PlanSubscriptionState =
  | "preview"
  | "verified"
  | "cancelled"
  | "held"
  | "unverified"
  | "complimentary";

/** Navigation to Shopify is independent from granting a verified entitlement. */
export async function loadPlansBilling(
  shop: PlanAccount,
  demo: boolean,
  dependencies: BillingDependencies = { pricingUrl, syncSubscription },
  complimentary = false,
) {
  let billingUrl: string | null = null;
  let billingMessage: string | undefined;
  let subscriptionState: PlanSubscriptionState = demo
    ? "preview"
    : "unverified";
  if (demo) return { billingUrl, billingMessage, subscriptionState };

  if (process.env.SHOPIFY_PRICING_ENABLED !== "true") {
    billingMessage =
      "Shopify pricing setup is in progress. The prices below are draft proposals; plan selection will open after the Shopify plans are configured. Contact support for help.";
  } else {
    try {
      billingUrl = dependencies.pricingUrl(shop.domain);
    } catch {
      billingMessage =
        "Shopify plan selection has not been configured correctly. Contact support to finish the setup, then retry.";
    }
  }

  if (complimentary) {
    return {
      billingUrl,
      billingMessage,
      subscriptionState: "complimentary" as const,
    };
  }

  try {
    const subscription = await dependencies.syncSubscription(
      shop.id,
      shop.domain,
    );
    subscriptionState = ["active", "trial"].includes(
      subscription.subscriptionStatus,
    )
      ? "verified"
      : subscription.subscriptionStatus === "cancelled"
        ? "cancelled"
        : subscription.subscriptionStatus === "reconciliation_required"
          ? "held"
          : "unverified";
  } catch {
    // syncSubscription still invalidates entitlement. A pricing link only opens
    // Shopify's approval page and never grants a plan or starts generation.
    billingMessage = billingUrl
      ? "We could not verify your subscription with Shopify. Image generation remains paused. You can still review plans in Shopify, retry this check, or contact support."
      : `${billingMessage} Your subscription could not be verified, so image generation remains paused.`;
  }
  return { billingUrl, billingMessage, subscriptionState };
}

export function planStatusPresentation(
  state: PlanSubscriptionState,
  plan: { key: string; name: string },
  planSelectionAvailable = true,
) {
  if (state === "complimentary") {
    return {
      currentPlanKey: plan.key,
      heading: plan.name,
      badge: "Free custom allowance",
      detail: null,
    };
  }
  if (state === "verified" || state === "preview") {
    return {
      currentPlanKey: plan.key,
      heading: plan.name,
      badge: state === "preview" ? "Preview plan" : "Current plan",
      detail: null,
    };
  }
  if (state === "cancelled") {
    return {
      currentPlanKey: null,
      heading: "No active subscription",
      badge: planSelectionAvailable ? "Choose a plan" : "Awaiting setup",
      detail: planSelectionAvailable
        ? "Shopify has not confirmed an active plan. Review the available plans in Shopify to continue."
        : "No active subscription has been approved. Plan selection will be available when Shopify pricing setup is complete.",
    };
  }
  if (state === "held") {
    return {
      currentPlanKey: null,
      heading: "Plan change under review",
      badge: "Generation paused",
      detail:
        "Your plan changed during a billing period with existing image usage. Contact support to review that usage before generating more images.",
    };
  }
  return {
    currentPlanKey: null,
    heading: "Subscription not verified",
    badge: "Verification needed",
    detail:
      "Your current plan and included allowance have not been confirmed by Shopify. Retry the subscription check or contact support.",
  };
}
