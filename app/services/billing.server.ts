import type { Shop } from "@prisma/client";
import { PLANS, getPlan } from "../domain/plans";
import { isDemoShop } from "../domain/demo";

export const ACTIVE_SUBSCRIPTION_QUERY = `query ActiveSubscription($appId: ID!, $shopId: ID!) {
  activeSubscription(appId: $appId, shopId: $shopId) {
    billingPeriod
    cancelAtEndOfCycle
    trialEndsAt
    currentBillingCycle { startTime endTime }
    items {
      handle
      description
      price {
        __typename
        active
        currency
        ... on FlatRatePrice { amount }
        ... on TieredPrice { tiersMode tiers { upTo amountPerUnit amount } }
      }
      usage { quantity cost { amount currencyCode } }
    }
    pendingUpdate { billingPeriod items { handle } }
  }
}`;

export class BillingConfigurationError extends Error {}
export class BillingUnavailableError extends Error {}

function environment(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new BillingConfigurationError(`Configure ${name} on the server.`);
  return value;
}

export function validShopDomain(domain: string): string {
  const normalized = domain.toLowerCase();
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(normalized)
  ) {
    throw new BillingConfigurationError("Invalid Shopify shop domain.");
  }
  return normalized;
}

export function pricingUrl(domain: string, planKey?: string): string {
  const normalized = validShopDomain(domain);
  if (planKey && !Object.hasOwn(PLANS, planKey))
    throw new BillingConfigurationError("Unknown plan.");
  const handle = environment("SHOPIFY_APP_HANDLE");
  if (!/^[a-z0-9](?:[a-z0-9-]{0,127}[a-z0-9])?$/.test(handle)) {
    throw new BillingConfigurationError(
      "SHOPIFY_APP_HANDLE must be your real app handle.",
    );
  }
  // Shopify documents plan_handle on return, not an outgoing preselection parameter.
  return `https://admin.shopify.com/store/${normalized.slice(0, -".myshopify.com".length)}/charges/${handle}/pricing_plans`;
}

type PartnerPrice =
  | {
      active: boolean;
      currency: string;
      __typename: "FlatRatePrice";
      amount: string;
    }
  | {
      active: boolean;
      currency: string;
      __typename: "TieredPrice";
      tiersMode: string;
      tiers: { upTo: number | null; amount: string; amountPerUnit: string }[];
    };
type PartnerSubscription = {
  billingPeriod: string;
  cancelAtEndOfCycle: boolean;
  trialEndsAt: string | null;
  currentBillingCycle: { startTime: string; endTime: string } | null;
  items: { handle: string; price: PartnerPrice }[];
  pendingUpdate?: { billingPeriod: string; items: { handle: string }[] } | null;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Decode conservatively: malformed/errored transport must not activate free access. */
export function decodeActiveSubscription(
  body: unknown,
): PartnerSubscription | null {
  const response = record(body);
  if (
    !response ||
    (response.errors !== undefined &&
      (!Array.isArray(response.errors) || response.errors.length > 0))
  ) {
    throw new BillingUnavailableError(
      "Shopify could not confirm this subscription. Please retry.",
    );
  }
  const data = record(response.data);
  if (!data || !Object.hasOwn(data, "activeSubscription")) {
    throw new BillingUnavailableError("Invalid Shopify subscription response.");
  }
  if (data.activeSubscription === null) return null;
  const subscription = record(data.activeSubscription);
  if (
    !subscription ||
    typeof subscription.billingPeriod !== "string" ||
    typeof subscription.cancelAtEndOfCycle !== "boolean" ||
    !(
      subscription.trialEndsAt === null ||
      typeof subscription.trialEndsAt === "string"
    ) ||
    !Array.isArray(subscription.items) ||
    subscription.items.length === 0
  ) {
    throw new BillingUnavailableError("Invalid Shopify subscription response.");
  }
  const cycle =
    subscription.currentBillingCycle === null
      ? null
      : record(subscription.currentBillingCycle);
  if (
    subscription.currentBillingCycle !== null &&
    (!cycle ||
      typeof cycle.startTime !== "string" ||
      typeof cycle.endTime !== "string")
  ) {
    throw new BillingUnavailableError("Invalid Shopify billing cycle.");
  }
  const items = subscription.items.map((value) => {
    const item = record(value),
      price = record(item?.price);
    if (
      !item ||
      typeof item.handle !== "string" ||
      !price ||
      typeof price.active !== "boolean" ||
      typeof price.currency !== "string" ||
      typeof price.__typename !== "string"
    ) {
      throw new BillingUnavailableError("Invalid Shopify subscription item.");
    }
    const common = { active: price.active, currency: price.currency };
    if (
      price.__typename === "FlatRatePrice" &&
      typeof price.amount === "string"
    ) {
      return {
        handle: item.handle,
        price: {
          ...common,
          __typename: "FlatRatePrice" as const,
          amount: price.amount,
        },
      };
    }
    if (
      price.__typename === "TieredPrice" &&
      typeof price.tiersMode === "string" &&
      Array.isArray(price.tiers)
    ) {
      const tiers = price.tiers.map((entry) => {
        const tier = record(entry);
        if (
          !tier ||
          !(
            tier.upTo === null ||
            (typeof tier.upTo === "number" && Number.isSafeInteger(tier.upTo))
          ) ||
          typeof tier.amount !== "string" ||
          typeof tier.amountPerUnit !== "string"
        ) {
          throw new BillingUnavailableError(
            "Invalid Shopify usage pricing tier.",
          );
        }
        return {
          upTo: tier.upTo as number | null,
          amount: tier.amount,
          amountPerUnit: tier.amountPerUnit,
        };
      });
      return {
        handle: item.handle,
        price: {
          ...common,
          __typename: "TieredPrice" as const,
          tiersMode: price.tiersMode,
          tiers,
        },
      };
    }
    throw new BillingUnavailableError(
      "Unsupported Shopify subscription price.",
    );
  });
  const rawPending = subscription.pendingUpdate;
  let pendingUpdate: PartnerSubscription["pendingUpdate"] = null;
  if (rawPending !== undefined && rawPending !== null) {
    const pending = record(rawPending);
    if (
      !pending ||
      typeof pending.billingPeriod !== "string" ||
      !Array.isArray(pending.items)
    ) {
      throw new BillingUnavailableError("Invalid Shopify pending plan change.");
    }
    const pendingItems = pending.items.map((value) => {
      const item = record(value);
      if (!item || typeof item.handle !== "string" || !item.handle) {
        throw new BillingUnavailableError("Invalid Shopify pending plan item.");
      }
      return { handle: item.handle };
    });
    pendingUpdate = {
      billingPeriod: pending.billingPeriod,
      items: pendingItems,
    };
  }
  return {
    billingPeriod: subscription.billingPeriod,
    cancelAtEndOfCycle: subscription.cancelAtEndOfCycle,
    trialEndsAt: subscription.trialEndsAt,
    currentBillingCycle: cycle
      ? {
          startTime: cycle.startTime as string,
          endTime: cycle.endTime as string,
        }
      : null,
    items,
    pendingUpdate,
  };
}

/** Display-only details from the verified contract; never an entitlement source. */
export type VerifiedSubscriptionDetails = {
  selectedPlanKey: string;
  trialEndsAt: string | null;
  currentBillingCycle: { startTime: string; endTime: string } | null;
  cancelAtEndOfCycle: boolean;
  scheduledPlanKey: string | null;
  scheduledEffectiveAt: string | null;
};

function configuredItemPlan(
  items: { handle: string }[],
  handles: Record<string, string>,
): string | null {
  const matches = Object.entries(handles).filter(([, handle]) =>
    items.some((item) => item.handle === handle),
  );
  return matches.length === 1 && Object.hasOwn(PLANS, matches[0][0])
    ? matches[0][0]
    : null;
}

/** Call only after subscriptionPatch validates the current contract and dates. */
function verifiedSubscriptionDetails(
  subscription: PartnerSubscription | null,
  handles: Record<string, string>,
): VerifiedSubscriptionDetails | null {
  if (!subscription) return null;
  const selectedPlanKey = configuredItemPlan(subscription.items, handles);
  if (!selectedPlanKey)
    throw new BillingConfigurationError(
      "The verified Shopify plan is unknown.",
    );
  const currentBillingCycle = subscription.currentBillingCycle
    ? {
        startTime: new Date(
          subscription.currentBillingCycle.startTime,
        ).toISOString(),
        endTime: new Date(
          subscription.currentBillingCycle.endTime,
        ).toISOString(),
      }
    : null;
  // Unknown future plans do not affect a valid current entitlement. Only show a
  // named scheduled plan when its monthly item handles identify one known plan.
  const pending = subscription.pendingUpdate;
  const scheduledPlanKey =
    pending?.billingPeriod === "EVERY_30_DAYS" &&
    new Set(pending.items.map((item) => item.handle)).size ===
      pending.items.length
      ? configuredItemPlan(pending.items, handles)
      : null;
  return {
    selectedPlanKey,
    trialEndsAt: currentBillingCycle
      ? null
      : new Date(subscription.trialEndsAt!).toISOString(),
    currentBillingCycle,
    cancelAtEndOfCycle: subscription.cancelAtEndOfCycle,
    scheduledPlanKey,
    scheduledEffectiveAt:
      scheduledPlanKey && currentBillingCycle
        ? currentBillingCycle.endTime
        : null,
  };
}

export type SubscriptionSnapshot = {
  planKey: string;
  imageLimit: number;
  createdAt: Date;
  periodStart: Date;
  periodEnd: Date;
  hasUsage?: boolean;
  billingModel?: string;
};
export type SubscriptionPatch = {
  planKey: string;
  billingModel?: string;
  subscriptionStatus:
    "active" | "trial" | "cancelled" | "reconciliation_required";
  subscriptionSyncedAt: Date;
  periodStart?: Date;
  periodEnd?: Date;
  imageLimit?: number;
  widgetEnabled?: boolean;
};

export function configuredPlanHandles(): Record<string, string> {
  return Object.fromEntries(
    Object.keys(PLANS).map((key) => [
      key,
      process.env[`SHOPIFY_PLAN_${key.toUpperCase()}_HANDLE`] || key,
    ]),
  );
}

function decimalCents(amount: string): number {
  if (!/^\d{1,12}(?:\.\d+)?$/.test(amount))
    throw new BillingConfigurationError("Invalid Shopify price amount.");
  const [whole, fraction = ""] = amount.split(".");
  if (
    fraction
      .slice(2)
      .split("")
      .some((digit) => digit !== "0")
  ) {
    throw new BillingConfigurationError(
      "The Shopify price cannot be represented by the app's cent-based budget.",
    );
  }
  const cents =
    Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
  if (!Number.isSafeInteger(cents))
    throw new BillingConfigurationError("Invalid Shopify price amount.");
  return cents;
}

const billingShopProof = Symbol("verified Shopify billing identity");
type VerifiedBillingShop = {
  readonly domain: string;
  readonly [billingShopProof]: true;
};
type AdminGraphql = (query: string) => Promise<Response>;
export const BILLING_SHOP_QUERY = `query SceneBillingShop {
  shop { id myshopifyDomain }
}`;

/** Verify fresh Shopify identity, never a request flag or remembered plan name. */
export async function verifyBillingShopIdentity(
  shopGid: string,
  domain: string,
  graphql?: AdminGraphql,
): Promise<VerifiedBillingShop> {
  const normalized = validShopDomain(domain);
  if (!/^gid:\/\/shopify\/Shop\/\d+$/.test(shopGid))
    throw new BillingConfigurationError(
      "The authenticated Shopify shop ID is missing.",
    );
  try {
    if (!graphql) {
      const { unauthenticated } = await import("../shopify.server");
      const { admin } = await unauthenticated.admin(normalized);
      graphql = (query) => admin.graphql(query);
    }
    const response = await graphql(BILLING_SHOP_QUERY);
    const body = record(await response.json());
    const data = record(body?.data);
    const shop = record(data?.shop);
    if (
      !response.ok ||
      !body ||
      (body.errors !== undefined &&
        (!Array.isArray(body.errors) || body.errors.length > 0)) ||
      shop?.id !== shopGid ||
      shop?.myshopifyDomain !== normalized
    ) {
      throw new BillingUnavailableError(
        "The no-charge subscription requires a matching authenticated Shopify shop identity.",
      );
    }
    return { domain: normalized, [billingShopProof]: true };
  } catch {
    throw new BillingUnavailableError(
      "Shopify could not verify this shop's billing identity. Please retry.",
    );
  }
}

function allSubscriptionPricesAreZero(
  subscription: PartnerSubscription,
): boolean {
  return (
    subscription.items.length > 0 &&
    subscription.items.every(({ price }) =>
      price.__typename === "FlatRatePrice"
        ? decimalCents(price.amount) === 0
        : price.tiers.length > 0 &&
          price.tiers.every(
            (tier) =>
              decimalCents(tier.amount) === 0 &&
              decimalCents(tier.amountPerUnit) === 0,
          ),
    )
  );
}

function permitsNoChargeContract(
  domain?: string,
  verified?: VerifiedBillingShop,
): boolean {
  if (
    domain &&
    verified?.[billingShopProof] === true &&
    verified.domain === domain
  )
    return true;
  if (
    process.env.NODE_ENV === "production" ||
    process.env.SHOPIFY_NO_CHARGE_TESTING !== "true" ||
    !domain
  )
    return false;
  const allowed = (process.env.SHOPIFY_TEST_STORE_DOMAINS || "")
    .split(",")
    .map((shop) => shop.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(validShopDomain(domain));
}

export function validateSubscriptionPrices(
  subscription: PartnerSubscription,
  planKey: string,
  recurringHandle: string,
  domain?: string,
  billingShop?: VerifiedBillingShop,
): "graduated_images" | "fixed_extra_cost_v1" {
  const plan = getPlan(planKey);
  // Shopify authorizes no-charge plans for development stores AND app reviewers.
  // Its canonical Partner contract, not the Admin partnerDevelopment flag,
  // defines the effective prices. Mixed prices never qualify for this case.
  // https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing#find-no-charge-subscriptions
  const noChargeContract =
    allSubscriptionPricesAreZero(subscription) &&
    permitsNoChargeContract(domain, billingShop);
  // activeSubscription.items is the current contract. Price.active only marks
  // whether a catalog price was replaced; it does not cancel that contract.
  // https://shopify.dev/docs/api/partner/2026-07/interfaces/Price#field-active
  const items = subscription.items;
  if (new Set(items.map((item) => item.handle)).size !== items.length) {
    throw new BillingConfigurationError(
      "The Shopify subscription contains duplicate billing items.",
    );
  }
  const recurring = items.find((item) => item.handle === recurringHandle);
  if (
    !recurring ||
    recurring.price.__typename !== "FlatRatePrice" ||
    recurring.price.currency !== "USD" ||
    decimalCents(recurring.price.amount) !==
      (noChargeContract ? 0 : plan.monthlyCents)
  ) {
    throw new BillingConfigurationError(
      "The Shopify recurring price differs from the configured USD plan.",
    );
  }
  if (planKey === "trial") {
    if (items.length !== 1)
      throw new BillingConfigurationError(
        "The free trial plan must not include extra billable items.",
      );
    return process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED === "true"
      ? "fixed_extra_cost_v1"
      : "graduated_images";
  }
  const fixedMeter = items.find((item) => item.handle === "extra_image_cost");
  if (fixedMeter) {
    // This separate model is opt-in. Never reinterpret an image-count event as
    // money, and never accept a recurring FlatRatePrice as a usage meter.
    if (
      process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED !== "true" ||
      items.length !== 2 ||
      fixedMeter.price.__typename !== "TieredPrice" ||
      fixedMeter.price.currency !== "USD" ||
      !["GRADUATED", "VOLUME"].includes(fixedMeter.price.tiersMode) ||
      fixedMeter.price.tiers.length !== 1 ||
      fixedMeter.price.tiers[0].upTo !== null ||
      decimalCents(fixedMeter.price.tiers[0].amount) !== 0 ||
      decimalCents(fixedMeter.price.tiers[0].amountPerUnit) !==
        (noChargeContract ? 0 : 100)
    ) {
      throw new BillingConfigurationError(
        "The fixed extra-image meter must be enabled and match exactly USD 1 per unit with no base fee or included meter units.",
      );
    }
    return "fixed_extra_cost_v1";
  }
  const meter = items.find((item) => item.handle === "image_generated");
  if (
    items.length !== 2 ||
    !meter ||
    meter.price.__typename !== "TieredPrice" ||
    meter.price.currency !== "USD" ||
    meter.price.tiersMode !== "GRADUATED" ||
    meter.price.tiers.length !== 2
  ) {
    throw new BillingConfigurationError(
      "The Shopify plan must contain exactly the configured graduated image meter.",
    );
  }
  const [included, overage] = [...meter.price.tiers].sort(
    (a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity),
  );
  if (
    included.upTo !== plan.includedImages ||
    decimalCents(included.amount) !== 0 ||
    decimalCents(included.amountPerUnit) !== 0 ||
    overage.upTo !== null ||
    decimalCents(overage.amount) !== 0 ||
    decimalCents(overage.amountPerUnit) !==
      (noChargeContract ? 0 : plan.extraImageCents)
  ) {
    throw new BillingConfigurationError(
      "The Shopify included image allowance or overage price differs from this app's budget configuration.",
    );
  }
  return "graduated_images";
}

export function subscriptionPatch(
  subscription: PartnerSubscription | null,
  current: SubscriptionSnapshot,
  handles: Record<string, string>,
  now = new Date(),
  domain?: string,
  billingShop?: VerifiedBillingShop,
): SubscriptionPatch {
  if (!subscription)
    return {
      planKey: current.planKey,
      subscriptionStatus: "cancelled",
      subscriptionSyncedAt: now,
      // Billing status gates paid access. Keep the merchant's widget preference
      // so a free custom allowance or later approved plan is not disabled.
    };
  const matches = Object.entries(handles).filter(([, handle]) =>
    subscription.items.some((item) => item.handle === handle),
  );
  if (matches.length !== 1 || !Object.hasOwn(PLANS, matches[0][0])) {
    throw new BillingConfigurationError(
      "The Shopify subscription plan does not match a configured app plan.",
    );
  }
  let planKey = matches[0][0];
  const billingModel = validateSubscriptionPrices(
    subscription,
    planKey,
    matches[0][1],
    domain,
    billingShop,
  );
  let start: Date, end: Date;
  if (!subscription.currentBillingCycle) {
    end = new Date(subscription.trialEndsAt || "invalid");
    if (!Number.isFinite(end.getTime()) || end <= now) {
      throw new BillingUnavailableError(
        "Shopify has not confirmed an active billing cycle or trial.",
      );
    }
    planKey = "trial";
    start =
      current.planKey === "trial" && current.periodStart < end
        ? current.periodStart
        : current.createdAt;
  } else {
    if (subscription.billingPeriod !== "EVERY_30_DAYS") {
      throw new BillingConfigurationError(
        "Image usage requires a monthly Shopify pricing plan.",
      );
    }
    start = new Date(subscription.currentBillingCycle.startTime);
    end = new Date(subscription.currentBillingCycle.endTime);
    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      start >= end ||
      start > now ||
      end <= now
    ) {
      throw new BillingUnavailableError(
        "Shopify has not confirmed the current billing cycle.",
      );
    }
  }
  const previousModel = current.billingModel ?? "graduated_images";
  const fixedToFixed =
    previousModel === "fixed_extra_cost_v1" &&
    billingModel === "fixed_extra_cost_v1";
  if (
    current.hasUsage &&
    start.getTime() === current.periodStart.getTime() &&
    (previousModel !== billingModel ||
      (current.planKey !== "trial" &&
        planKey !== current.planKey &&
        !fixedToFixed))
  ) {
    // A fixed-to-fixed change preserves each job's quote and completed cost.
    // Legacy usage or a model migration still needs a genuinely new cycle;
    // never rewrite or resubmit the old graduated image-count events.
    // The billing status gates generation. Preserve the merchant's widget preference
    // so verified recovery neither disables an enabled widget nor enables a paused one.
    return {
      planKey: current.planKey,
      subscriptionStatus: "reconciliation_required",
      subscriptionSyncedAt: now,
    };
  }
  return {
    planKey,
    billingModel,
    subscriptionStatus: planKey === "trial" ? "trial" : "active",
    subscriptionSyncedAt: now,
    periodStart: start,
    periodEnd: end,
    ...(planKey !== current.planKey
      ? { imageLimit: getPlan(planKey).includedImages }
      : {}),
  };
}

// This limiter protects one process. Multiple production replicas need a shared limiter.
let partnerRequestTail: Promise<void> = Promise.resolve();
let partnerNextRequestAt = 0;
async function partnerSlot() {
  const slot = partnerRequestTail.then(async () => {
    const delay = Math.max(0, partnerNextRequestAt - Date.now());
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    partnerNextRequestAt = Date.now() + 275;
  });
  partnerRequestTail = slot.catch(() => undefined);
  await slot;
}

export async function fetchActiveSubscription(
  shopGid: string,
  fetcher: typeof fetch = fetch,
) {
  if (!/^gid:\/\/shopify\/Shop\/\d+$/.test(shopGid)) {
    throw new BillingConfigurationError(
      "The authenticated Shopify shop ID is missing.",
    );
  }
  const orgId = environment("SHOPIFY_PARTNER_ORG_ID"),
    token = environment("SHOPIFY_PARTNER_ACCESS_TOKEN");
  const appId = environment("SHOPIFY_PARTNER_APP_ID");
  if (!/^\d+$/.test(orgId) || !/^gid:\/\/shopify\/App\/\d+$/.test(appId)) {
    throw new BillingConfigurationError(
      "Invalid Shopify Partner organization or app ID.",
    );
  }
  await partnerSlot();
  let response: Response;
  try {
    response = await fetcher(
      `https://partners.shopify.com/${orgId}/api/2026-07/graphql.json`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": token,
        },
        body: JSON.stringify({
          query: ACTIVE_SUBSCRIPTION_QUERY,
          variables: { appId, shopId: shopGid },
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch {
    throw new BillingUnavailableError(
      "Shopify billing is temporarily unavailable. Please retry.",
    );
  }
  if (!response.ok)
    throw new BillingUnavailableError(
      `Shopify billing request failed (${response.status}). Please retry.`,
    );
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new BillingUnavailableError(
      "Shopify returned an invalid subscription response.",
    );
  }
  return decodeActiveSubscription(data);
}

type OperatorRecheckContext = { actor: string; reason: string };
type SubscriptionRefresh = {
  shop: Shop;
  subscription: VerifiedSubscriptionDetails | null;
  auditId: string | null;
  heldBillingEvents: number;
};
const PLAN_CHANGE_HOLD_PREFIX = "PLAN_CHANGE_REVIEW_REQUIRED:";

function reviewOutcome(
  shop: Pick<Shop, "status" | "subscriptionStatus">,
  heldBillingEvents = 0,
) {
  const historicalNotice = heldBillingEvents
    ? ` ${heldBillingEvents} earlier image billing event(s) remain blocked for external review.`
    : "";
  if (shop.subscriptionStatus === "reconciliation_required") {
    return {
      outcome: "held" as const,
      message:
        "The plan changed during a cycle with existing image usage. Generation remains paused until the next verified cycle or a documented usage reconciliation procedure is available." +
        historicalNotice,
    };
  }
  if (["active", "trial"].includes(shop.subscriptionStatus)) {
    return {
      outcome: "verified" as const,
      message:
        shop.status === "active"
          ? "Shopify subscription verified. Existing widget settings are unchanged." +
            historicalNotice
          : "Shopify subscription verified. The store remains paused." +
            historicalNotice,
    };
  }
  return {
    outcome: "inactive" as const,
    message:
      "Shopify has no active subscription. Image generation remains paused." +
      historicalNotice,
  };
}

async function refreshSubscription(
  shopId: string,
  domain: string,
  review?: OperatorRecheckContext,
  fetcher: typeof fetch = fetch,
  identityGraphql?: AdminGraphql,
): Promise<SubscriptionRefresh> {
  const normalized = validShopDomain(domain);
  const { default: db } = await import("../db.server");
  const shop = await db.shop.findFirst({
    where: { id: shopId, domain: normalized },
  });
  if (!shop) throw new BillingConfigurationError("Shop account not found.");
  if (shop.status === "uninstalled")
    throw new BillingConfigurationError(
      "The app must be installed before checking billing.",
    );
  if (!shop.shopifyShopId)
    throw new BillingConfigurationError(
      "Verify your Shopify shop ID before checking billing.",
    );
  try {
    const subscription = await fetchActiveSubscription(
      shop.shopifyShopId,
      fetcher,
    );
    const handles = configuredPlanHandles();
    const hasPaidPlan = subscription?.items.some((item) =>
      Object.entries(handles).some(
        ([key, handle]) => key !== "trial" && handle === item.handle,
      ),
    );
    // Contract terms come only from a fresh server-side Partner API response
    // for the configured app and this authenticated shop GID. Request hints or
    // store classification never authorize a no-charge plan. Repeat matching
    // Admin identity verification when the canonical contract is wholly zero;
    // ordinary paid terms are still checked exactly on every refresh.
    const billingShop =
      subscription && hasPaidPlan && allSubscriptionPricesAreZero(subscription)
        ? await verifyBillingShopIdentity(
            shop.shopifyShopId,
            normalized,
            identityGraphql,
          )
        : undefined;
    return await db.$transaction(async (tx) => {
      const current = await tx.shop.findUniqueOrThrow({
        where: { id: shop.id },
      });
      if (current.status === "uninstalled")
        throw new BillingConfigurationError("The app is no longer installed.");
      // The response belongs to the version read before the remote request.
      // A slower refresh must not replace a newer verified plan or a quota write.
      if (current.updatedAt.getTime() !== shop.updatedAt.getTime())
        throw new BillingUnavailableError(
          "The account changed during verification. Please retry.",
        );
      // Serialize plan changes with reservations, completions and operator
      // pauses. A stale quota read must never be adopted after a worker writes.
      const locked = await tx.shop.updateMany({
        where: { id: current.id, updatedAt: shop.updatedAt },
        data: {
          updatedAt: new Date(
            Math.max(Date.now(), current.updatedAt.getTime() + 1),
          ),
        },
      });
      if (locked.count !== 1)
        throw new BillingUnavailableError(
          "The account changed during verification. Please retry.",
        );
      const period = await tx.usagePeriod.findUnique({
        where: {
          shopId_start: { shopId: current.id, start: current.periodStart },
        },
      });
      const data = subscriptionPatch(
        subscription,
        {
          ...current,
          hasUsage: Boolean(
            period && (period.succeeded > 0 || period.reserved > 0),
          ),
        },
        handles,
        new Date(),
        normalized,
        billingShop,
      );
      if (data.imageLimit !== undefined) {
        // A Shopify plan is still verified while a free allowance supplies
        // access. Preserve that allowance's shared merchant safety limit.
        // Assignment changes use the same Shop lock, so this lookup and the
        // plan update cannot race an operator activation or revocation.
        const allowanceAt = new Date();
        const allowance = await tx.customPlanAssignment.findFirst({
          where: {
            shopId: current.id,
            status: "active",
            startsAt: { lte: allowanceAt },
            endsAt: { gt: allowanceAt },
          },
          select: { id: true },
        });
        if (allowance) delete data.imageLimit;
      }
      let newlyHeldPending = 0,
        newlyHeldInFlight = 0;
      if (data.subscriptionStatus === "reconciliation_required" && period) {
        const where = {
          shopId: current.id,
          usageEvent: { periodId: period.id },
        };
        const pending = await tx.billingOutbox.updateMany({
          where: { ...where, status: "pending" },
          data: {
            status: "blocked",
            lastError: `${PLAN_CHANGE_HOLD_PREFIX} Prior usage pricing is unverified after a same-cycle plan change. Preserve this event and review Shopify event/charge evidence before any retry or correction.`,
          },
        });
        const sending = await tx.billingOutbox.updateMany({
          where: { ...where, status: "sending" },
          data: {
            status: "blocked",
            lastError: `${PLAN_CHANGE_HOLD_PREFIX} An in-flight request may already have reached Shopify before the plan change. Receipt and price allocation require external review; do not retry or correct automatically.`,
          },
        });
        newlyHeldPending = pending.count;
        newlyHeldInFlight = sending.count;
      }
      // Keep a local operator pause. Billing changes never unpause an account.
      const updated = await tx.shop.update({ where: { id: current.id }, data });
      const holdTransition =
        data.subscriptionStatus === "reconciliation_required" &&
        current.subscriptionStatus !== "reconciliation_required";
      const fixedPlanTransition =
        data.billingModel === "fixed_extra_cost_v1" &&
        (current.planKey !== updated.planKey ||
          current.billingModel !== updated.billingModel);
      const heldBillingEvents = review
        ? await tx.billingOutbox.count({
            where: {
              shopId: current.id,
              status: "blocked",
              lastError: { startsWith: PLAN_CHANGE_HOLD_PREFIX },
            },
          })
        : 0;
      const audit =
        review ||
        holdTransition ||
        fixedPlanTransition ||
        newlyHeldPending ||
        newlyHeldInFlight
          ? await tx.auditLog.create({
              data: {
                shopId: current.id,
                actor: review?.actor || "shopify-subscription-sync",
                action: review
                  ? "billing.operator_recheck"
                  : fixedPlanTransition
                    ? "billing.fixed_plan_changed"
                    : "billing.plan_change_hold",
                details: JSON.stringify({
                  reason:
                    review?.reason ||
                    (fixedPlanTransition
                      ? "Verified fixed-meter plan change; historical charges and reservations retained."
                      : "Verified Shopify plan changed within a cycle with existing image usage."),
                  outcome: reviewOutcome(updated).outcome,
                  newlyHeldPending,
                  newlyHeldInFlight,
                  heldBillingEvents,
                  before: {
                    planKey: current.planKey,
                    billingModel: current.billingModel,
                    subscriptionStatus: current.subscriptionStatus,
                    periodStart: current.periodStart,
                    periodEnd: current.periodEnd,
                  },
                  after: {
                    planKey: updated.planKey,
                    billingModel: updated.billingModel,
                    subscriptionStatus: updated.subscriptionStatus,
                    periodStart: updated.periodStart,
                    periodEnd: updated.periodEnd,
                    subscriptionSyncedAt: updated.subscriptionSyncedAt,
                  },
                  retainedUsagePeriod: period
                    ? {
                        id: period.id,
                        start: period.start,
                        end: period.end,
                        generated: period.succeeded,
                        reserved: period.reserved,
                        estimatedCents: period.estimatedCents,
                      }
                    : null,
                  financialAdjustment: "none",
                }),
              },
            })
          : null;
      return {
        shop: updated,
        subscription: verifiedSubscriptionDetails(subscription, handles),
        auditId: audit?.id ?? null,
        heldBillingEvents,
      };
    });
  } catch (error) {
    // Invalidate only the version this refresh checked. A delayed failure must
    // not clear a newer successful verification or another account update.
    await db.shop.updateMany({
      where: {
        id: shop.id,
        status: { not: "uninstalled" },
        updatedAt: shop.updatedAt,
      },
      data: { subscriptionStatus: "unknown", subscriptionSyncedAt: null },
    });
    throw error;
  }
}

export async function syncSubscriptionWithDetails(
  shopId: string,
  domain: string,
  options: {
    fetcher?: typeof fetch;
    identityGraphql?: AdminGraphql;
  } = {},
): Promise<{ shop: Shop; subscription: VerifiedSubscriptionDetails | null }> {
  const refreshed = await refreshSubscription(
    shopId,
    domain,
    undefined,
    options.fetcher,
    options.identityGraphql,
  );
  return { shop: refreshed.shop, subscription: refreshed.subscription };
}

export async function syncSubscription(
  shopId: string,
  domain: string,
): Promise<Shop> {
  return (await syncSubscriptionWithDetails(shopId, domain)).shop;
}

export type OperatorBillingRecheckResult = {
  outcome: "verified" | "held" | "inactive";
  shop: Shop;
  auditId: string;
  heldBillingEvents: number;
  message: string;
};

/** Caller must authenticate the operator and require a same-origin POST. */
export async function recheckSubscriptionForOperator(
  shopId: string,
  actor: string,
  reason: string,
  options: { fetcher?: typeof fetch; identityGraphql?: AdminGraphql } = {},
): Promise<OperatorBillingRecheckResult> {
  if (process.env.DEMO_MODE === "true") {
    throw new BillingConfigurationError(
      "Shopify billing re-checks require a connected app with demo mode disabled.",
    );
  }
  if (
    typeof actor !== "string" ||
    !actor.trim() ||
    actor.trim().length > 150 ||
    typeof reason !== "string" ||
    reason.trim().length < 3 ||
    reason.trim().length > 1000
  ) {
    throw new BillingConfigurationError(
      "An operator identity and review reason (3–1000 characters) are required.",
    );
  }
  const { default: db } = await import("../db.server");
  const shop = await db.shop.findUnique({ where: { id: shopId } });
  if (!shop) throw new BillingConfigurationError("Shop account not found.");
  const review = { actor: actor.trim(), reason: reason.trim() };
  try {
    const refreshed = await refreshSubscription(
      shop.id,
      shop.domain,
      review,
      options.fetcher,
      options.identityGraphql,
    );
    if (!refreshed.auditId) {
      throw new BillingUnavailableError(
        "The billing re-check could not be audited.",
      );
    }
    return {
      ...reviewOutcome(refreshed.shop, refreshed.heldBillingEvents),
      shop: refreshed.shop,
      auditId: refreshed.auditId,
      heldBillingEvents: refreshed.heldBillingEvents,
    };
  } catch (error) {
    // A successful review is atomic with its audit. A failed review never resumes
    // generation; the normal refresh path has invalidated cached entitlement.
    await db.auditLog.create({
      data: {
        shopId: shop.id,
        actor: review.actor,
        action: "billing.operator_recheck_failed",
        details: JSON.stringify({
          reason: review.reason,
          error:
            error instanceof BillingConfigurationError ||
            error instanceof BillingUnavailableError
              ? error.message
              : "The billing verification or audit write failed.",
          financialAdjustment: "none",
        }),
      },
    });
    throw error;
  }
}

export async function setDemoPlan(
  shopId: string,
  planKey: string,
): Promise<Shop> {
  if (
    process.env.DEMO_MODE !== "true" ||
    process.env.NODE_ENV === "production"
  ) {
    throw new BillingConfigurationError(
      "Demo plan switching is available only in local demo mode.",
    );
  }
  if (!Object.hasOwn(PLANS, planKey))
    throw new BillingConfigurationError("Unknown plan.");
  const { default: db } = await import("../db.server");
  const shop = await db.shop.findUnique({ where: { id: shopId } });
  if (!shop || !isDemoShop(shop.domain)) {
    throw new BillingConfigurationError(
      "Demo plan switching is restricted to the demo fixture stores.",
    );
  }
  const plan = getPlan(planKey),
    now = new Date();
  return db.shop.update({
    where: { id: shopId },
    data: {
      planKey,
      subscriptionStatus: planKey === "trial" ? "trial" : "active",
      subscriptionSyncedAt: now,
      imageLimit: plan.includedImages,
    },
  });
}
