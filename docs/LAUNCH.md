# Launch checks

The local implementation is ready to continue development. It has not been published to the Shopify App Store.

## Current verified evidence

- Seventy-four automated tests passed across real SQLite transactions/filesystem checks, billing transport/pricing and audited re-checks, catalog rules, encrypted official Shopify session storage, image-provider contracts and production worker configuration.
- TypeScript, ESLint and the production application build passed.
- Production dependency audit reported zero vulnerabilities; both SQLite and PostgreSQL schemas validated. PostgreSQL runtime behavior still needs a live database test.
- HTTP smoke test: repeat the same shopper generation request -> same job; one successful image -> usage increases by one; wrong preview capability and cross-origin form denied.
- Local browser: catalog/variant selection and sample preview, merchant widget/usage controls, draft plan switching, studio validation, merchant/operator ticket replies and resolution.
- Merchant/operator views checked at desktop and 375px width.
- Catalog GraphQL validates against Admin API 2026-10 without deprecated fields. Partner activeSubscription query validates against 2026-07.
- Shopify development store `scene-studio-development.myshopify.com` created with sample products under **Shenoda Nashed**.
- **Scene Studio** registered and linked under that organization. Current local Shopify app/extension configuration validation returned `valid: true`, no issues.
- Development preview started successfully, and the actual embedded merchant overview loaded inside Shopify admin with zero real usage, a disabled widget and unverified billing. Access/refresh tokens persisted encrypted.
- Saved the app block in development draft themes. The CLI storefront preview loaded the live published catalog through the signed app proxy. Add-selection-to-cart was verified with the Sunset variant at quantity two and a second product at quantity one; no checkout was submitted.

Local images are clearly labeled fixtures. They do not verify the OpenAI provider, product fidelity or live Shopify billing.

## Required before a merchant pilot

1. Initial development-store installation, embedded overview and saving widget controls are verified. Still test expiring-token refresh, reinstall and remaining browser navigation/forms in the Shopify host.
2. Add your OpenAI key and selected image model through server secrets. Verify an actual multi-reference edit with consent, correctly count one delivered image and confirm failed/unknown provider outcomes do not cause a second request.
3. The draft theme block, signed proxy catalog and exact variant/quantity cart addition are verified for the development store's USD market. Still verify alternative market prices, partial availability, subscription-only products, mobile storefronts and real generated previews before publishing a merchant's theme.
4. Configure final Shopify App Pricing monthly plans and `image_generated` graduated usage tiers. Set actual recurring item handle mappings and Partner API credentials. Verify no-charge billing only on the exact allowlisted development store; inspect event validation logs and compare aggregate Shopify usage with the local ledger.
5. Verify cancellation, frozen billing, uninstall/reinstall, trial-to-paid transition and billing-period rollover. The operator can re-check verified entitlement with an audit reason, but cannot override an ambiguous same-cycle plan-change hold. Historical held events require Shopify billing evidence and an audited reconciliation procedure; do not promise instant mid-cycle changes.
6. Connect a live PostgreSQL database and shared private storage. Execute migrations and transaction concurrency checks on PostgreSQL; SQLite checks are not evidence of PostgreSQL runtime behavior.
7. Test the Docker web/worker deployment and HTTPS reverse proxy on the selected host. Keep preview storage out of backups or enforce the stated retention on backups. Monitor worker progress and physical cleanup, especially crashes close to expiry.
8. Exercise all privacy/uninstall webhooks using genuine HMAC deliveries; test invalid signatures and repeat delivery. Confirm no photos/output survive redaction or uninstall. Anonymous shopper uploads are not linked to customer-account records; customer-data webhook handlers therefore do not query customer/order APIs.
9. Test operator authentication and access protection over HTTPS. Keep encryption/session keys stable and protected; document credential recovery, rotation and support procedures.
10. Run dependency vulnerability review, full keyboard/screen-reader accessibility checks, mobile storefront checks and storefront/admin performance measurements in Shopify's actual host environment.

## Required before App Store submission

- Choose the final app name, branding, pricing and support contact.
- Prepare accurate public privacy policy, terms, data-processing disclosures and provider retention statement under your business identity; verify legal text separately.
- Set a monitored support email, support hours and response policy. In-app tickets currently have no external email notifications.
- Implement production error/queue/cleanup/billing monitoring and alerts. Operator totals are internal estimates, not recognized revenue or payout confirmation.
- Prepare listing copy, icon, real product screenshots, reviewer instructions and an accessible working app URL.
- Verify public distribution, API permissions, mandatory privacy endpoints and complete Shopify's App Store review requirements.
- Publish only after the production deployment, billing and end-to-end test evidence is approved. `shopify app deploy` updates app configuration/extensions; it does not host your web app.

Source references: [Shopify App Store requirements](https://shopify.dev/docs/apps/launch/app-requirements-checklist), [privacy compliance](https://shopify.dev/docs/apps/build/privacy-law-compliance), [Shopify App Pricing](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing), [theme app extensions](https://shopify.dev/docs/apps/build/online-store/theme-app-extensions), [OpenAI image generation](https://developers.openai.com/api/docs/guides/image-generation).

