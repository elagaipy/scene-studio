# Launch Scene Studio

Reviewed on 2026-10-14. Scene Studio is a working development app. Uploading its source to GitHub, building it successfully and previewing it on localhost do not publish the app or complete Shopify App Store review.

## The next practical step

Choose a production host and app domain. The current architecture needs an always-running Node.js web process, a background worker, PostgreSQL and one persistent private filesystem shared by web and worker. A Docker-capable server can run the supplied `docker-compose.yml` behind an HTTPS reverse proxy. The supplied container/database deployment still needs a real staging run.

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) hosts static content. The private GitHub repository stores this app's source and runs CI; it does not provide the required application server, database or durable worker.

## 1. Prepare staging and production

- Choose separate staging and production databases, credentials and Shopify app configurations. Preserve a development configuration so a later `shopify app dev` tunnel cannot replace production URLs.
- Put the server behind HTTPS. `shopify.app.toml` currently contains `https://your-app.example.com`; replace the application URL and OAuth callback with the actual host URL in the production configuration.
- Configure private secrets on the host using `.env.example` as a key inventory. Do not commit `.env` or paste secrets into logs, tickets or chat.
- Set `NODE_ENV=production`, `DEMO_MODE=false` and `SHOPIFY_NO_CHARGE_TESTING=false` for production. Use the real app credentials, Partner organization/app IDs and Partner token; stable `SESSION_ENCRYPTION_KEY`, `STOREFRONT_SESSION_SECRET` and `OPERATOR_SESSION_SECRET`; an operator password hash; and the selected OpenAI key/model. See [private setup](SETUP-KEYS.md).
- Configure `DATABASE_URL` for PostgreSQL and a persistent `PRIVATE_STORAGE_PATH` shared by web and worker. With the supplied Compose stack, also set `POSTGRES_PASSWORD`; use a strong URL-safe value because Compose interpolates it into the connection URL.
- Keep the database private. Encrypt and back up database data, and test restore. Exclude temporary photo/preview storage from backups or enforce the same documented deletion policy on those backups.
- Begin with one web instance and one worker. Subscription verification currently uses a per-process Partner API limiter; additional replicas need coordinated rate limiting and verified storage semantics.

Shopify's [deployment guide](https://shopify.dev/docs/apps/launch/deployment/deploy-to-hosting-service) separates hosted application deployment from Shopify configuration deployment. `npm run deploy` publishes app configuration and extensions to Shopify; it does not host the web process, worker or database.

## 2. Exercise the hosted application

1. Build the container, run `npm run setup` against the staging PostgreSQL database, and start the web process and worker. Keep migrations before accepting traffic or generation work. The supplied Compose worker currently waits for the web container to start, not for migrations or web readiness; validate startup/restart behavior on the selected host.
2. Check HTTPS, `/health`, Shopify embedded navigation, proxy traffic and operator login. `/health` checks database availability only; add separate worker/queue/cleanup monitoring.
3. Test PostgreSQL concurrent reservations, duplicate requests, completion, failed/uncertain provider outcomes and migration/restart behavior. Existing SQLite tests do not establish PostgreSQL runtime behavior.
4. Confirm private images cannot be fetched without the correct merchant session or shopper capability, become inaccessible at expiry and are physically removed by the worker. Verify cleanup after crashes, redaction and uninstall.
5. Install through Shopify, then test refresh/expiry, cancellation, uninstall and reinstall. Test the app in Shopify admin with third-party cookies blocked.

## 3. Finish billing and one controlled image test

- Finalize the proposed prices and allowances against measured provider and hosting costs. Configure Shopify App Pricing, exact recurring item handles and the case-sensitive `image_generated` usage meter as described in [billing setup](BILLING.md).
- Test plan selection, decline, free/trial allowance, paid entitlement, cancellation, expired/frozen status, billing-period rollover and reinstall. The development app and `scene-studio-development.myshopify.com` belong to the same Partner organization; use its explicitly allowlisted no-charge configuration and confirm the Shopify approval screen shows zero charges.
- Run a consented OpenAI image test and reconcile one accessible delivered image with one local usage entry and one immutable App Events record. Provider API usage can cost money even when Shopify billing is in no-charge test mode.
- Inspect Shopify App Billing Event validation logs and authoritative subscription usage. An accepted event response alone is not confirmation of a merchant charge.
- **Resolve same-cycle paid plan changes before charging public merchants.** The current safety mechanism pauses generation when a verified paid plan changes within a cycle that already has usage. There is no completed self-service reconciliation workflow; operator re-check cannot override the hold. Verify a supported upgrade/downgrade strategy and historical usage allocation with Shopify evidence. Do not promise seamless upgrades until it works.

[Shopify App Pricing](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing) supports recurring/usage plans and no-charge development testing. Configure and verify the actual account plans; local demo plan changes are simulations.

## 4. Verify the updated theme block

Follow [theme compatibility and customization](THEME-COMPATIBILITY.md). Test the updated block in draft Horizon and Dawn themes and the merchant's actual theme, including narrow placements, mobile, editor reloads, multiple block instances, custom colors and locale-aware cart behavior. Only list specific themes as tested after recording evidence.

The zero-price tier requires Powered by attribution. Verified paid entitlement can hide it. Leave `SHOPIFY_APP_STORE_URL` empty until the real listing is published, then configure that HTTPS listing URL on the server. Before publication the attribution is plain text, not a placeholder App Store link.

Measure storefront/admin performance and complete keyboard, screen-reader, contrast, zoom and mobile checks in Shopify's actual host environment. A smaller asset or a passing build does not establish a Lighthouse or accessibility score.

## 5. Prepare the App Store submission

- Choose final app branding and the business identity responsible for the service.
- Publish accessible privacy policy and terms pages with an actual support contact. Cover uploaded photos, generated outputs, usage records, tickets, subprocessors, OpenAI retention and deletion/backup behavior accurately. The repository currently does not contain completed public legal pages.
- Connect every privacy/support link to a working public destination. Set support hours and a response process; tickets currently have no external email notifications.
- Verify genuine signed privacy/uninstall webhooks, invalid signatures and repeat delivery. The required `customers/data_request`, `customers/redact` and `shop/redact` subscriptions are configured; that is implementation evidence, not a completed live-delivery test. See [Shopify privacy compliance](https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance).
- Remove manual shop-domain installation/login forms before submission and rely on Shopify-owned install entry points. Verify redirect, immediate authentication and reinstall behavior on the hosted app.
- Add production error, queue, cleanup and billing alerts. Record incident, recovery and secret-rotation procedures. Operator totals are internal estimates, not payout confirmation.
- Select public distribution, complete the listing, pricing, app icon/screenshots, reviewer access and testing instructions. Supply enough access for review of paid features and image generation without exposing production secrets.
- Deploy the verified production configuration/extensions, test the deployed app, and submit through Shopify's review flow. Hosting and submission are separate milestones; only Shopify can approve the listing. See [submission instructions](https://shopify.dev/docs/apps/launch/app-store-review/submit-app-for-review).

## Evidence already available

- The appearance/branding update passed 94 automated tests, TypeScript, ESLint and production build. Its extension passed Shopify AI Toolkit full-theme validation with no findings. Use the current GitHub Actions result for the published commit. The separate Polaris validator could not run because its bundled type catalog was missing; application TypeScript checks passed.
- SQLite transactions, storage cleanup, provider contracts, usage limits, idempotency, billing transport, encrypted Shopify sessions and worker configuration have automated coverage. PostgreSQL schemas validate, but a live database deployment still needs verification.
- Merchant/operator demo flows were checked at desktop and 375px width. Local fixtures are labeled and make no paid AI or Shopify billing calls.
- The app is registered under **Shenoda Nashed** and installed on `scene-studio-development.myshopify.com`. Earlier Shopify development checks covered the embedded overview, encrypted sessions, draft theme block, signed proxy catalog and selected variant/quantity cart addition. No checkout was submitted.
- The updated local preview was checked for live appearance changes, split/stacked layout, selection, route remount and 320px CSS-width mobile layout without horizontal overflow. Prior live Shopify checks predate this update; updated-theme acceptance, OpenAI output quality, actual billing charges and production readiness remain unverified.

## Local App Store pre-submission review

The Shopify AI Toolkit's canonical review requirements were fetched with `shopify doc fetch` on 2026-10-14. This is a review of the locally checkable subset; Shopify reviews additional requirements at submission time. It is not approval or a production certification.

- Likely passing: 27.
- Likely failing: 2.
- Needs review: 5.
- Conditional/opt-in groups skipped: 9.

### Requirements that need review

- **1.2.2 Implement Shopify App Pricing correctly.** Hosted pricing redirects, Partner subscription verification and idempotent usage events exist. Live accept/decline, billing-event validation, actual totals and reinstall subscription approval have not been verified.
- **2.3.3 Redirect to the app UI after installation.** Managed authentication and embedded app routing exist and worked in an earlier development install. Verify a fresh install on the final hosted URL.
- **2.3.4 Require authentication after reinstall.** Token/session deletion and shop reactivation logic exist. Verify genuine uninstall, token invalidation, reinstall and current billing status end to end.
- **3.1.1 Use valid TLS.** Production preflight requires HTTPS; the actual domain/certificate/reverse proxy are not deployed and the committed app URL is a placeholder.
- **5.1.5 Make collected shopper data accessible to the merchant.** The merchant Studio shows recent generated outputs/status during retention, while original photos are held privately and expire. Confirm that the data visibility/export approach and disclosed short retention satisfy the requirement without exposing other shoppers' data.

### Requirements that are likely failing

- **1.2.3 Allow pricing plan changes.** Plan selection is self-service, but a same-cycle paid-plan change with existing usage currently disables generation until a new verified cycle or a reconciliation procedure that has not been completed. Resolve this before public paid use.
- **2.3.1 Initiate installation from Shopify-owned surfaces.** The template landing/login routes still offer manual shop-domain entry. Replace these production forms with the Shopify-owned installation/open-app flow and recheck them before submission.

### Skipped groups

- 5.2 Payment: no payment extension or payment-gateway scopes.
- 5.3 Payment facilitator: opt-in not requested.
- 5.4 Purchase option: no customer payment-method, subscription-contract or deferred-payment scopes.
- 5.5 Product sourcing: opt-in not requested.
- 5.6 Checkout customization: no checkout UI extension.
- 5.7 Sales channel: no channel configuration extension.
- 5.8 Post purchase: no post-purchase extension.
- 5.9 Mobile app builders: opt-in not requested.
- 5.10 Donation: opt-in not requested.

Review resources: [App Store requirements](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements), [app best practices](https://shopify.dev/docs/apps/launch/shopify-app-store/best-practices), [billing](https://shopify.dev/docs/apps/launch/billing), [submit for review](https://shopify.dev/docs/apps/launch/app-store-review/submit-app-for-review).
