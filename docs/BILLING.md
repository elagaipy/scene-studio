# Scene Studio billing

Implementation notes updated 16 October 2026. Activation and submission status belong to the dated release record; source configuration alone does not prove live billing is enabled.

## Plans and integration

This public app uses **Shopify App Pricing**. Shopify hosts plan approval, creates the subscription, and invoices the recurring charge and reported usage. Do not add framework `billing.request` or Admin `appSubscriptionCreate` / `appUsageRecordCreate` calls. [Shopify App Pricing](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing)

| Plan    | Monthly fee | Included images | Additional image |
| ------- | ----------: | --------------: | ---------------: |
| Trial   |       USD 0 |              10 |      Unavailable |
| Starter |      USD 19 |             100 |         USD 0.20 |
| Growth  |      USD 49 |             400 |         USD 0.15 |
| Scale   |     USD 149 |           1,500 |         USD 0.10 |

The current model is `fixed_extra_cost_v1`. Every paid plan has exactly two USD items: its configured monthly recurring fee and **`extra_image_cost`**, a flat per-unit meter represented by one unbounded `TieredPrice` tier at **USD 1 per unit**, with no tier base fee and no included Shopify meter units. Both `VOLUME` and `GRADUATED` are accepted for that single tier. The app applies included images before reporting charge amounts. The Trial plan contains only its zero recurring fee and no usage meter. [Usage charges](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing/subscription-billing/setup-usage-charges)

For example, a successful Starter image beyond its included allowance reports the exact decimal value `"0.20"` to `extra_image_cost`. At USD 1 per unit, that represents a 20-cent charge. Included images send no billing event. This meter changes how usage is transported, not the merchant-facing per-image prices. Image quantities remain separately recorded in the app.

## Verified entitlement

`activeSubscription(appId, shopId)` in the Partner API is authoritative. Current `items` grant access; `pendingUpdate` never grants the future plan early. A replaced catalog price can have `active:false` while remaining the current subscription price. The validator checks exact handles, currency, monthly fee, meter shape, cycle dates, and item count. Unknown or malformed contracts fail closed. Trial access requires an authoritative current cycle or unexpired trial end. A null subscription cancels access. [Active subscription](https://shopify.dev/docs/api/partner/2026-07/active-subscription)

Keep `SHOPIFY_PARTNER_ACCESS_TOKEN` server-side with Manage apps permission. Configure the actual Partner organization number, app GID, app handle, and recurring item handles. The Partner organization number can differ from the Dev Dashboard organization number. The query uses Partner API `2026-07`; its schema was validated. The Admin identity query uses `2026-10`. No keys or private session values belong in logs or usage attributes.

Failed verification invalidates cached access. The application requires a fresh entitlement for generation, and the worker periodically refreshes installed accounts. Subscription updates use compare-and-swap protection so an older response cannot replace newer verified state or quota writes. Operator rechecks create an audit record and preserve store pauses, image limits, usage, reservations, and event keys. They do not issue financial adjustments.

## Development-store contracts

Shopify App Pricing makes both effective recurring and usage prices zero on eligible development-store subscriptions. For the app's own Partner organization this does not require the �Free for partners and developers� option. That option governs availability to other Partners' development stores. The Billing API `test` field does not apply. [Pass app review](https://shopify.dev/docs/apps/launch/app-store-review/pass-app-review)

The production app accepts this canonical no-charge contract only after a fresh Admin API query, authenticated with that store's encrypted offline session, verifies **all** of these facts:

- The returned shop GID matches the installed account's stored Shopify ID.
- The returned `myshopifyDomain` matches the account domain.
- `shop.plan.partnerDevelopment` is exactly `true`.
- The current named paid contract is wholly zero-priced, with the exact expected meter structure.

Every subscription refresh repeats this check when needed. A store converted to merchant billing, a mismatched identity, an unavailable response, GraphQL errors, or mixed zero/nonzero prices cannot keep the no-charge exception. Normal merchant prices remain strictly validated. [ShopPlan](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/ShopPlan)

Keep `SHOPIFY_NO_CHARGE_TESTING=false` in production. The old environment-only allowlist exists for isolated nonproduction fixtures and never bypasses production verification. The startup check still rejects that flag in production. No-charge tests retain conservative app budget estimates based on list rates; those estimates are not invoiced charges.

## Request accounting and plan changes

Before contacting the image provider, a transaction freezes the request's plan, included allowance, extra-image rate, cycle, and maximum charge. The app reserves both quantity and anticipated extra cost. At most eight fixed-model jobs can be active per shop. Failed jobs release their exact reservations and generate no usage event. A successful image can cost less than its reservation if an included slot is available, but never more.

A confirmed same-cycle fixed-to-fixed plan change applies to new requests. Images already completed in the cycle still count against the new allowance. Prior completed charges and in-flight maximum quotes are not repriced. A genuine new cycle starts a new allowance. Pending changes remain pending. Work from a replaced cycle is rejected before starting the provider, and late completions cannot be moved into the new cycle. An effective paid-to-free change waives the in-flight extra fee.

Free operator allowances are separate, have explicit dates and limits, and generate no usage charges. They do not cancel a Shopify subscription. Expiry returns access to the verified Shopify plan.

## Event delivery and limits

Each successful extra image persists one immutable outbox event in the same transaction as its usage record. The event uses the original completion time, exact decimal charge, and stable idempotency key `extra:<job-id>`. Retry the same event on transport uncertainty; do not change its key, amount, or timestamp. Included images create no outbox charge.

The sender authenticates using the app client ID and secret at `https://api.shopify.com/auth/access_token` and submits to `https://api.shopify.com/app/2026-10/events`. It refreshes bearer tokens using their expiry. Event attributes contain only the numeric usage value. HTTP `202` plus `success:true` means accepted for asynchronous processing, not confirmed billing. Inspect Dev Dashboard App Billing Event results. [App Events](https://shopify.dev/docs/api/app-events/latest), [Create events](https://shopify.dev/docs/api/app-events/latest/creating-events)

The delivery worker checks the current local verified cycle and billing model. Closed-cycle, mismatched, or malformed events are blocked for review; they are never relabeled as current usage. Shopify App Pricing has no native usage cap, so the app enforces the merchant's quantity and extra-cost budget before admission. Requests, completions, plan changes, and budget edits serialize those decisions. Multiple production replicas would need a shared Partner API rate limiter; the current process limiter is not a cluster-wide limit.

## Legacy records and financial corrections

Existing `graduated_images` records retain their `image_generated` meter and integer image values. Never convert or resubmit them as dollar amounts. A model transition with usage in the same cycle remains held for review; a genuine new cycle may adopt the fixed model. Historical blocked records remain blocked even if current access is restored. Previously accepted events stay intact.

The app has no automatic financial correction, refund, negative-event, or historical replay feature. Review ambiguous accepted events and closed-cycle problems against Shopify evidence before any authorized adjustment. Local `estimatedCents` and an accepted outbox row are not invoice receipts. No-charge tests prove tested contract and event behavior but cannot prove monetary proration or every real-money invoice scenario.

## Activation checklist

1. Configure and save the real recurring items and fixed meter above in Shopify, including a verified free Trial plan.
2. Test each hosted approval/return, canonical entitlement, meter event, and duplicate retry on an eligible development store; preserve no-charge evidence. See [acceptance record](BILLING-ACCEPTANCE.md).
3. Deploy the verified development-store handling and fixed accounting before activation. Preserve backups and all billing evidence.
4. Enable Shopify App Pricing in the Partner Dashboard only after its readiness checks are satisfied. Enable `SHOPIFY_PRICING_ENABLED=true` and `SHOPIFY_FIXED_USAGE_BILLING_ENABLED=true` in the app and worker together. Keep `DEMO_MODE=false` and `SHOPIFY_NO_CHARGE_TESTING=false`.
5. Verify the hosted pricing page and authenticated return, current plan, new image admission, budget controls, and worker health. Activation flags alone are not successful live verification.

The hosted selection URL is `https://admin.shopify.com/store/{store_handle}/charges/{app_handle}/pricing_plans`. The incoming `plan_handle` is informational. The authenticated return must refresh Partner state before granting access. A temporary verification error leaves the independent Shopify management link available but does not grant generation. [Plan selection](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing/redirect-plan-selection-page)
