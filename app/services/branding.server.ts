import type { Shop } from "@prisma/client";
import { PLAN_LIST } from "../domain/plans";

type BrandingShop = Pick<
  Shop,
  | "status"
  | "planKey"
  | "subscriptionStatus"
  | "subscriptionSyncedAt"
  | "periodStart"
  | "periodEnd"
> & { complimentary?: boolean };

// Match the existing generation entitlement freshness window. A stale paid-plan
// label alone must never grant permission to remove the storefront credit.
const SUBSCRIPTION_MAX_AGE_MS = 300_000;
const REFRESH_RETRY_MS = 60_000;
const MAX_REFRESH_ENTRIES = 128;
const APP_HOME_URL = "https://scene-studio.online/";

function paidPlan(planKey: string): boolean {
  return PLAN_LIST.some(
    (plan) => plan.key === planKey && plan.monthlyCents > 0,
  );
}

export function appStoreListingUrl(value: string | undefined): string | null {
  if (!value) return null;
  const candidate = value.trim();
  // A published listing has one slug. Do not accept redirect parameters,
  // credentials, encoded path separators, or links supplied by a theme setting.
  if (
    !/^https:\/\/apps\.shopify\.com\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.test(
      candidate,
    )
  )
    return null;
  return candidate.replace(/\/$/, "");
}

export function storefrontBranding(
  shop: BrandingShop,
  now = new Date(),
  listingUrl = process.env.SHOPIFY_APP_STORE_URL,
): { required: boolean; url: string | null } {
  const currentTime = now.getTime();
  const verifiedAt = shop.subscriptionSyncedAt?.getTime() ?? NaN;
  const verificationAge = currentTime - verifiedAt;
  const canHide =
    !shop.complimentary &&
    shop.status === "active" &&
    paidPlan(shop.planKey) &&
    shop.subscriptionStatus === "active" &&
    verificationAge >= 0 &&
    verificationAge <= SUBSCRIPTION_MAX_AGE_MS &&
    shop.periodStart.getTime() <= currentTime &&
    shop.periodEnd.getTime() > currentTime;

  return {
    required: !canHide,
    url: appStoreListingUrl(listingUrl) || APP_HOME_URL,
  };
}

type BrandingTenant = BrandingShop & Pick<Shop, "id" | "domain">;
type RefreshEntry = {
  pending?: Promise<BrandingShop | null>;
  retryAt: number;
};

// Public sessions refresh an idle paid shop at most once concurrently per
// process. Failures retain the credit and back off without breaking shopping.
// The bounded map never retains credentials or shopper session tokens.
export function createStorefrontBrandingResolver(
  refresh: (shopId: string, domain: string) => Promise<BrandingShop>,
  clock: () => Date = () => new Date(),
) {
  const refreshes = new Map<string, RefreshEntry>();

  return async function resolveStorefrontBranding(
    shop: BrandingTenant,
    demo = false,
  ): Promise<{ required: boolean; url: string | null }> {
    const now = clock();
    const branding = storefrontBranding(shop, now);
    if (
      demo ||
      shop.complimentary ||
      !branding.required ||
      shop.status !== "active" ||
      !paidPlan(shop.planKey) ||
      !["active", "unknown"].includes(shop.subscriptionStatus) ||
      !Number.isFinite(now.getTime())
    )
      return branding;

    // The identity comes from the authenticated proxy, never the request body.
    const key = `${shop.id}:${shop.domain}`;
    const existing = refreshes.get(key);
    if (existing?.pending) {
      const updated = await existing.pending;
      return updated ? storefrontBranding(updated, clock()) : branding;
    }
    if (existing && existing.retryAt > now.getTime()) return branding;

    // Evict expired backoffs, preserving in-flight work and its single-flight
    // guarantee. At capacity, require branding until a later request can retry.
    for (const [entryKey, entry] of refreshes) {
      if (!entry.pending && entry.retryAt <= now.getTime())
        refreshes.delete(entryKey);
    }
    if (refreshes.size >= MAX_REFRESH_ENTRIES) return branding;

    const entry: RefreshEntry = { retryAt: 0 };
    entry.pending = Promise.resolve()
      .then(() => refresh(shop.id, shop.domain))
      .then((updated) => {
        if (storefrontBranding(updated, clock()).required) {
          entry.retryAt = clock().getTime() + REFRESH_RETRY_MS;
        } else {
          refreshes.delete(key);
        }
        return updated;
      })
      .catch(() => {
        entry.retryAt = clock().getTime() + REFRESH_RETRY_MS;
        return null;
      })
      .finally(() => {
        entry.pending = undefined;
      });
    refreshes.set(key, entry);
    const updated = await entry.pending;
    return updated ? storefrontBranding(updated, clock()) : branding;
  };
}
