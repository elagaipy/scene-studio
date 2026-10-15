import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appStoreListingUrl,
  createStorefrontBrandingResolver,
  storefrontBranding,
} from "../app/services/branding.server";

const now = new Date("2026-10-14T12:00:00.000Z");
const paidShop = {
  id: "test-shop-id",
  domain: "test-shop.myshopify.com",
  status: "active",
  planKey: "starter",
  subscriptionStatus: "active",
  subscriptionSyncedAt: new Date(now.getTime() - 60_000),
  periodStart: new Date("2026-10-01T00:00:00.000Z"),
  periodEnd: new Date("2026-10-31T00:00:00.000Z"),
};

test("only a verified, current paid plan may hide the storefront credit", () => {
  for (const planKey of ["starter", "growth", "scale"]) {
    assert.deepEqual(storefrontBranding({ ...paidShop, planKey }, now, ""), {
      required: false,
      url: "https://scene-studio.online/",
    });
  }
  for (const planKey of [
    "trial",
    "free",
    "unknown",
    "__proto__",
    "constructor",
  ]) {
    assert.equal(
      storefrontBranding({ ...paidShop, planKey }, now, "").required,
      true,
      planKey,
    );
  }
});

test("concurrent stale paid sessions share a refresh for their authenticated shop", async () => {
  let calls = 0;
  let complete!: (shop: typeof paidShop) => void;
  const refresh = createStorefrontBrandingResolver(
    async (id, domain) => {
      calls++;
      assert.equal(id, paidShop.id);
      assert.equal(domain, paidShop.domain);
      return new Promise<typeof paidShop>((resolve) => {
        complete = resolve;
      });
    },
    () => now,
  );
  const stale = {
    ...paidShop,
    subscriptionSyncedAt: new Date(now.getTime() - 600_000),
  };
  const sessions = Array.from({ length: 12 }, () => refresh(stale));
  await Promise.resolve();
  assert.equal(calls, 1);
  complete(paidShop);
  for (const branding of await Promise.all(sessions)) {
    assert.equal(branding.required, false);
  }
});

test("failed verification keeps branding, backs off and can recover", async () => {
  let time = now.getTime();
  let calls = 0;
  const refresh = createStorefrontBrandingResolver(
    async () => {
      calls++;
      if (calls === 1) throw new Error("Billing unavailable");
      return { ...paidShop, subscriptionSyncedAt: new Date(time) };
    },
    () => new Date(time),
  );
  const stale = { ...paidShop, subscriptionSyncedAt: new Date(time - 600_000) };
  const failed = await Promise.all(
    Array.from({ length: 12 }, () => refresh(stale)),
  );
  assert.equal(calls, 1);
  assert.ok(failed.every((branding) => branding.required));
  time += 59_999;
  const unverified = {
    ...stale,
    subscriptionStatus: "unknown",
    subscriptionSyncedAt: null,
  };
  assert.equal((await refresh(unverified)).required, true);
  assert.equal(calls, 1);
  time += 1;
  assert.equal((await refresh(unverified)).required, false);
  assert.equal(calls, 2);
});

test("paid refresh results never override cancellation or uncertainty", async () => {
  const stale = {
    ...paidShop,
    subscriptionSyncedAt: new Date(now.getTime() - 600_000),
  };
  for (const subscriptionStatus of [
    "cancelled",
    "unknown",
    "reconciliation_required",
  ]) {
    const refresh = createStorefrontBrandingResolver(
      async () => ({
        ...paidShop,
        subscriptionStatus,
      }),
      () => now,
    );
    assert.equal((await refresh(stale)).required, true);
  }
});

test("free, verified, inactive and demo sessions do not contact billing", async () => {
  const refresh = createStorefrontBrandingResolver(
    async () => {
      assert.fail("This session must not contact billing");
    },
    () => now,
  );
  assert.equal((await refresh(paidShop)).required, false);
  const stale = { ...paidShop, subscriptionSyncedAt: null };
  assert.equal((await refresh(stale, true)).required, true);
  assert.equal((await refresh({ ...stale, planKey: "trial" })).required, true);
  assert.equal((await refresh({ ...stale, status: "paused" })).required, true);
  assert.equal(
    (await refresh({ ...stale, subscriptionStatus: "cancelled" })).required,
    true,
  );
});

test("refresh failures stay bounded across many stores and expired entries are released", async () => {
  let time = now.getTime();
  let calls = 0;
  const refresh = createStorefrontBrandingResolver(
    async () => {
      calls++;
      throw new Error("Billing unavailable");
    },
    () => new Date(time),
  );
  const stale = { ...paidShop, subscriptionSyncedAt: null };
  for (let i = 0; i < 140; i++) {
    assert.equal(
      (await refresh({ ...stale, id: `store-${i}` })).required,
      true,
    );
  }
  assert.equal(calls, 128);
  time += 60_000;
  assert.equal((await refresh({ ...stale, id: "next-store" })).required, true);
  assert.equal(calls, 129);
});

test("trial, cancelled, unknown and reconciliation-held subscriptions keep branding", () => {
  for (const subscriptionStatus of [
    "trial",
    "cancelled",
    "unknown",
    "reconciliation_required",
    "frozen",
    "pending",
  ]) {
    assert.equal(
      storefrontBranding({ ...paidShop, subscriptionStatus }, now, "").required,
      true,
      subscriptionStatus,
    );
  }
  for (const status of ["paused", "uninstalled"]) {
    assert.equal(
      storefrontBranding({ ...paidShop, status }, now, "").required,
      true,
      status,
    );
  }
});

test("missing, stale, future or invalid verification fails closed", () => {
  for (const subscriptionSyncedAt of [
    null,
    new Date(now.getTime() - 300_001),
    new Date(now.getTime() + 1),
    new Date("invalid"),
  ]) {
    assert.equal(
      storefrontBranding({ ...paidShop, subscriptionSyncedAt }, now, "")
        .required,
      true,
    );
  }
  assert.equal(
    storefrontBranding(
      { ...paidShop, subscriptionSyncedAt: new Date(now.getTime() - 300_000) },
      now,
      "",
    ).required,
    false,
  );
});

test("expired or not-yet-started billing periods cannot hide branding", () => {
  for (const dates of [
    { periodEnd: now },
    { periodEnd: new Date(now.getTime() - 1) },
    { periodStart: new Date(now.getTime() + 1) },
    { periodStart: new Date("invalid") },
    { periodEnd: new Date("invalid") },
  ]) {
    assert.equal(
      storefrontBranding({ ...paidShop, ...dates }, now, "").required,
      true,
    );
  }
  assert.equal(
    storefrontBranding(paidShop, new Date("invalid"), "").required,
    true,
  );
});

test("the credit links only to a configured direct Shopify App Store listing", () => {
  const listing = "https://apps.shopify.com/scene-studio";
  assert.equal(appStoreListingUrl(listing), listing);
  assert.equal(appStoreListingUrl(` ${listing}/ `), listing);
  assert.deepEqual(
    storefrontBranding({ ...paidShop, planKey: "trial" }, now, listing),
    { required: true, url: listing },
  );
});

test("missing or unsafe listing destinations retain a link to the official app homepage", () => {
  for (const value of [
    undefined,
    "",
    " ",
    "/scene-studio",
    "//apps.shopify.com/scene-studio",
    "javascript:alert(1)",
    "http://apps.shopify.com/scene-studio",
    "https://apps.shopify.com",
    "https://apps.shopify.com/",
    "https://apps.shopify.com.evil.example/scene-studio",
    "https://evil.example/scene-studio",
    "https://user:password@apps.shopify.com/scene-studio",
    "https://apps.shopify.com:444/scene-studio",
    "https://apps.shopify.com/scene-studio?redirect=https://evil.example",
    "https://apps.shopify.com/scene-studio#redirect",
    "https://apps.shopify.com/a/../scene-studio",
    "https://apps.shopify.com/%2f%2fevil.example",
    "https://apps.shopify.com/scene-studio/reviews",
    "https://apps.shopify.com/scene-\nstudio",
    "https://apps.shopify.com\\@evil.example/scene-studio",
  ]) {
    assert.equal(appStoreListingUrl(value), null, value);
    assert.deepEqual(
      storefrontBranding({ ...paidShop, planKey: "trial" }, now, value ?? ""),
      { required: true, url: "https://scene-studio.online/" },
      value,
    );
  }
});

test("free custom allowances retain branding even when the underlying Shopify plan is paid", async () => {
  assert.equal(
    storefrontBranding({ ...paidShop, complimentary: true }, now, "").required,
    true,
  );
  let refreshed = false;
  const resolve = createStorefrontBrandingResolver(
    async () => {
      refreshed = true;
      return paidShop;
    },
    () => now,
  );
  const result = await resolve({
    ...paidShop,
    id: "custom-branding-shop",
    domain: "custom-branding.myshopify.com",
    complimentary: true,
  });
  assert.equal(result.required, true);
  assert.equal(refreshed, false);
});
