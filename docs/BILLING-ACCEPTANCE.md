# Shopify billing acceptance record

Updated 28 November 2026 for `fixed_extra_cost_v1`; live observations below remain dated October 2026. This document distinguishes observed Shopify no-charge results from local automated coverage. It does not prove a real merchant charge or app publication.

## Contract under test

| Plan    | Monthly fee | Included images | Additional image |
| ------- | ----------: | --------------: | ---------------: |
| Trial   |       USD 0 |              10 |      Unavailable |
| Starter |      USD 19 |             100 |         USD 0.20 |
| Growth  |      USD 49 |             400 |         USD 0.15 |
| Scale   |     USD 149 |           1,500 |         USD 0.10 |

Each paid contract has its recurring item and `extra_image_cost` at USD 1 per unit with no base fee or included meter units. The app reports the immutable extra-image amount, for example `"0.20"`, after applying its allowance. Trial has no usage meter. See [implementation and activation](BILLING.md).

Shopify no-charge contracts are identified by configured paid-plan handles and wholly zero effective recurring/usage prices in the authoritative Partner response. This applies to app reviewers as well as development stores; the corrected source verifies matching Admin shop identity without requiring `partnerDevelopment:true`. Exact USD terms, meter shape and identity checks remain. No environment-only production bypass is permitted. Synthetic events must remain limited to a confirmed no-charge test contract with separate test keys. Never generate hundreds of paid AI images to cross an allowance. [No-charge subscriptions](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing#find-no-charge-subscriptions), [Reviewer testing](https://shopify.dev/changelog/posts/app-pricing-more-plans-no-charge-plan-testing-and-negative-and-fractional-app-events).

## Recorded results

The private release report and preserved server evidence for 15 October 2026 contain before/after Partner snapshots, immutable event payloads, receipt results, and Shopify App Billing Event detail screenshots. No API keys or shopper data belong in committed evidence.

| Check                               | Evidence and scope                                                                                                                                                                             |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Private fixed-meter test            | Shopify event result SUCCESS for `0.20`; effective charge USD 0.                                                                                                                               |
| Exact duplicate event               | Repeating the original key, timestamp, and value left aggregate usage at 0.2.                                                                                                                  |
| Revised Starter                     | Approved with owner consent; cycle began 2026-10-15 12:40:53 UTC; `0.20` event SUCCESS; quantity 0.2, charge USD 0.                                                                            |
| Revised Growth                      | Approved with owner consent; cycle began 2026-10-15 12:42:23 UTC; `0.15` event SUCCESS; quantity 0.15, charge USD 0.                                                                           |
| Revised Scale                       | Approved with owner consent; cycle began 2026-10-15 12:43:41 UTC; `0.10` event SUCCESS; quantity 0.1, charge USD 0.                                                                            |
| Observed plan transitions           | Each tested development approval started a new billing cycle and reset the Shopify meter quantity. This is not proof that all merchant changes start a new cycle.                              |
| Release b5394aa local suite         | 254 passed; typecheck, lint, and build passed; GitHub CI run 38734667472 succeeded.                                                                                                            |
| Production-image PostgreSQL fixture | 19 passed, including concurrency, budget changes, frozen charges, plan changes, replaced cycles, and duplicate requests. Zero provider and billing-delivery calls.                             |
| October identity guard (superseded) | The previous source additionally required `partnerDevelopment:true`. That classification gate was too narrow for Shopify review-store testing and is removed by the November correction below. |

These tests used synthetic billing events, not generated AI images. They did not increment the merchant image ledger. The existing free allowance was observed unchanged at 5 of 100 images after b5394aa deployment.

## November 28 correction — source and automated coverage

The reviewer recording shows Shopify's hosted pricing as “Free to test” while the app reports an unverified subscription. The former development-classification gate can reject the documented no-charge reviewer contract; the source now uses current canonical terms and matching shop identity. Local fixtures cover production verification with `partnerDevelopment:false` and with no classification field, all three paid plans, no-charge-to-ordinary-price transitions, fresh identity mismatch rejection, and unchanged strict rejection of mixed prices and unexpected meters.

Additional regressions cover paid-plan identity during a ten-image trial, scheduled-plan display without early access, custom allowances alongside paid contracts, preserved custom safety limits and usage, and stale concurrent responses. This source correction is not evidence that the review store's live contract has succeeded yet. Deployment, accept/decline/return, verify controls and reinstall must still be checked against Shopify before resubmission.

## Required release verification

| Case                              | Required verification                                                                                                                                                                                                |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Activation and return             | Verify Shopify App Pricing is enabled, both app/worker flags are enabled, the hosted page opens, and the authenticated return grants only the current canonical contract.                                            |
| No-charge billing identity        | Live read must match the installed shop GID/domain; the production app must accept the canonical wholly zero-priced contract even when development classification is false or absent, without fixture flags.         |
| Trial lifecycle                   | Confirm the actual Trial cycle or trial end and 10-image allowance. Do not describe it as lifetime free unless that behavior is explicitly supported.                                                                |
| Completed and failed generation   | Verify a real small preview workflow, failed-job reservation release, and no charge event for included images. Automated tests provide boundary/concurrency coverage.                                                |
| Same-cycle fixed transition       | Automated tests must preserve historical charges and frozen maximum quotes while applying the current allowance to new requests. Actual no-charge tests observed new cycles, not every same-cycle merchant scenario. |
| Pending downgrade and free change | Pending items must not change current access; an effective free contract must stop new usage charges.                                                                                                                |
| Outbox failure and old cycles     | Asynchronous validation must be monitored. Closed-cycle records remain blocked, with original timestamps and keys retained.                                                                                          |
| Uninstall and privacy             | Verify required webhook handling and retain no unnecessary shopper data. Outstanding billing events need the documented reporting procedure, not timestamp rewriting.                                                |

HTTP 202 alone never completes an event test. Inspect the final App Billing Event result and reconcile its quantity against Partner state. No-charge tests cannot prove real-money invoice arithmetic or proration. App estimates are not payment receipts. [App Events validation](https://shopify.dev/docs/api/app-events/latest/creating-events)

## Legacy graduated records

The old `graduated_images` / `image_generated` path is preserved for existing records. A used same-cycle transition between models remains held; historical pending/sending events associated with a hold remain blocked. The fixed model does not recalculate, convert, replay, or refund those records. A fresh verified cycle permits future fixed-model access without releasing historical events.

Shopify Support was contacted with authorization about pricing allocation and closed-cycle behavior. Support confirmed closed-cycle rejection and the lack of billing-validation webhooks; the developer escalation remains useful for scenarios not established by the recorded tests. Do not present a support escalation or aggregate quantity match as a guarantee of financial allocation.

Any future financial correction requires evidence of the original charge and an authorized supported correction or credit procedure. Preserve accepted, pending, blocked, and uncertain records. Never reset the ledger or invent a new timestamp to make totals match.
