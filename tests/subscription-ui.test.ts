import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SubscriptionCheckButton,
  SubscriptionTiming,
} from "../app/components/subscription-status";
import { authenticatedBillingReturnPath } from "../app/services/billing-return";
import type { VerifiedSubscriptionDetails } from "../app/services/billing.server";

test("subscription verification is enabled at rest and disabled only while checking", () => {
  const ready = renderToStaticMarkup(
    createElement(SubscriptionCheckButton, {
      checking: false,
      onCheck: () => {},
    }),
  );
  assert.doesNotMatch(ready, /disabled|loading=/);
  assert.match(ready, /Verify subscription with Shopify/);
  const busy = renderToStaticMarkup(
    createElement(SubscriptionCheckButton, {
      checking: true,
      onCheck: () => {},
    }),
  );
  assert.match(busy, /disabled="true"/);
  assert.match(busy, /Checking subscription/);
});

const current: VerifiedSubscriptionDetails = {
  selectedPlanKey: "growth",
  trialEndsAt: null,
  currentBillingCycle: {
    startTime: "2026-11-01T00:00:00Z",
    endTime: "2026-12-01T00:00:00Z",
  },
  cancelAtEndOfCycle: false,
  scheduledPlanKey: null,
  scheduledEffectiveAt: null,
};

test("paid trial names the approved plan while explaining the unchanged non-billable allowance", () => {
  const trial = {
    ...current,
    currentBillingCycle: null,
    trialEndsAt: "2026-12-01T00:00:00Z",
  };
  const html = renderToStaticMarkup(
    createElement(SubscriptionTiming, {
      subscription: trial,
      trialImages: 10,
      complimentary: false,
    }),
  );
  assert.match(html, /Growth trial/);
  assert.match(html, /You selected Growth in Shopify/);
  assert.match(html, /10 images with no extra usage charges/);
  assert.match(html, /Monthly billing has not started/);
  const custom = renderToStaticMarkup(
    createElement(SubscriptionTiming, {
      subscription: trial,
      trialImages: 10,
      complimentary: true,
    }),
  );
  assert.match(custom, /You selected Growth/);
  assert.doesNotMatch(custom, /Your trial includes 10/);
});

test("scheduled downgrade keeps the current plan visible and explains its effective time", () => {
  const html = renderToStaticMarkup(
    createElement(SubscriptionTiming, {
      subscription: {
        ...current,
        scheduledPlanKey: "starter",
        scheduledEffectiveAt: "2026-12-01T00:00:00Z",
      },
      trialImages: 10,
      complimentary: false,
    }),
  );
  assert.match(html, /Plan change scheduled/);
  assert.match(html, /Starter is scheduled to start/);
  assert.match(html, /Growth remains your current subscription until then/);
});

test("verified cancellation is disclosed without claiming immediate loss of the current cycle", () => {
  const html = renderToStaticMarkup(
    createElement(SubscriptionTiming, {
      subscription: { ...current, cancelAtEndOfCycle: true },
      trialImages: 10,
      complimentary: false,
    }),
  );
  assert.match(html, /This subscription is set to end/);
  assert.match(html, /Dec 1, 2026/);
});

test("authenticated Shopify approval returns route to verification and preserve signed query bytes", () => {
  const query =
    "?shop=example.myshopify.com&plan_handle=growth&host=with%20space&hmac=example";
  assert.equal(
    authenticatedBillingReturnPath(
      new Request(`https://scene-studio.online/app${query}`),
      false,
    ),
    `/app/plans${query}`,
  );
  const untrusted =
    "?plan_handle=unknown&returnTo=https%3A%2F%2Fattacker.example";
  assert.equal(
    authenticatedBillingReturnPath(
      new Request(`https://scene-studio.online/app${untrusted}`),
      false,
    ),
    `/app/plans${untrusted}`,
  );
  assert.equal(
    authenticatedBillingReturnPath(
      new Request("https://scene-studio.online/app"),
      false,
    ),
    null,
  );
  assert.equal(
    authenticatedBillingReturnPath(
      new Request(`http://localhost:3000/app${query}`),
      true,
    ),
    null,
  );
});
