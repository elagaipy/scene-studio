import {
  pricingUrl,
  syncSubscriptionWithDetails,
  type VerifiedSubscriptionDetails,
} from "./billing.server";

type PlanAccount = { id: string; domain: string };
type BillingDependencies = {
  pricingUrl: typeof pricingUrl;
  syncSubscriptionWithDetails: (
    shopId: string,
    domain: string,
  ) => Promise<{
    shop: { subscriptionStatus: string };
    subscription: VerifiedSubscriptionDetails | null;
  }>;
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
  dependencies: BillingDependencies = {
    pricingUrl,
    syncSubscriptionWithDetails,
  },
  complimentary = false,
) {
  let billingUrl: string | null = null;
  let billingMessage: string | undefined;
  let subscriptionState: PlanSubscriptionState = demo
    ? "preview"
    : "unverified";
  let subscription: VerifiedSubscriptionDetails | null = null;
  if (demo)
    return {
      billingUrl,
      billingMessage,
      subscriptionState,
      subscription,
      effectiveAccessComplimentary: complimentary,
    };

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

  try {
    // A free allowance is an independent entitlement, not proof that no paid
    // Shopify contract exists. Always verify billing and present both states.
    const refreshed = await dependencies.syncSubscriptionWithDetails(
      shop.id,
      shop.domain,
    );
    subscription = refreshed.subscription;
    subscriptionState = ["active", "trial"].includes(
      refreshed.shop.subscriptionStatus,
    )
      ? "verified"
      : refreshed.shop.subscriptionStatus === "cancelled"
        ? "cancelled"
        : refreshed.shop.subscriptionStatus === "reconciliation_required"
          ? "held"
          : "unverified";
  } catch {
    // Failed verification still invalidates paid access, but must not imply a
    // separately active operator allowance has stopped or grant a paid plan.
    const verificationMessage = complimentary
      ? "We could not verify your Shopify subscription. Your free custom allowance remains available. Retry this check or contact support to confirm any Shopify charges."
      : "We could not verify your subscription with Shopify. Image generation remains paused. You can still review plans in Shopify, retry this check, or contact support.";
    billingMessage = billingMessage
      ? `${billingMessage} ${verificationMessage}`
      : verificationMessage;
  }
  return {
    billingUrl,
    billingMessage,
    subscriptionState,
    subscription,
    effectiveAccessComplimentary: complimentary,
  };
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
