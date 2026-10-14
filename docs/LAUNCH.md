# Launch Scene Studio

Reviewed on 2026-10-14. Scene Studio is a working development app. Uploading its source to GitHub, building it successfully and previewing it on localhost do not publish the app or complete Shopify App Store review.

## The next practical step

Supply the production app domain and public publisher/support identity, then complete deployment and acceptance checks. The owner approved and provisioned a DigitalOcean Basic Droplet in London on 2026-10-14 with 2 GB RAM, 2 vCPUs and 60 GB storage at USD 18/month before taxes, with no paid add-ons. The architecture needs an always-running Node.js web process, a background worker, PostgreSQL and one persistent private filesystem shared by web and worker. The supplied container/database deployment still needs a real staging run.

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) hosts static content. The private GitHub repository stores this app's source and runs CI; it does not provide the required application server, database or durable worker.

## 1. Prepare staging and production

- Choose separate staging and production databases, credentials and Shopify app configurations. Preserve a development configuration so a later `shopify app dev` tunnel cannot replace production URLs.
- Put the server behind HTTPS. `shopify.app.toml` currently contains `https://your-app.example.com`; replace the application URL and OAuth callback with the actual host URL in the production configuration.
- Configure private secrets on the host using `.env.example` as a key inventory. Do not commit `.env` or paste secrets into logs, tickets or chat.
- Set `NODE_ENV=production`, `DEMO_MODE=false` and `SHOPIFY_NO_CHARGE_TESTING=false` for production. Use the real app credentials, Partner organization/app IDs and Partner token; stable `SESSION_ENCRYPTION_KEY`, `STOREFRONT_SESSION_SECRET` and `OPERATOR_SESSION_SECRET`; an operator password hash; and the selected OpenAI key/model. See [private setup](SETUP-KEYS.md).
- Configure `DATABASE_URL` for PostgreSQL and a persistent `PRIVATE_STORAGE_PATH` shared by web and worker. With the supplied Compose stack, also set a strong `POSTGRES_PASSWORD`; the container entrypoint safely URL-encodes it when constructing the internal connection URL.
- Keep the database private. Encrypt and back up database data, and test restore. Exclude temporary photo/preview storage from backups or enforce the same documented deletion policy on those backups.
- Begin with one web instance and one worker. Subscription verification currently uses a per-process Partner API limiter; additional replicas need coordinated rate limiting and verified storage semantics.

Shopify's [deployment guide](https://shopify.dev/docs/apps/launch/deployment/deploy-to-hosting-service) separates hosted application deployment from Shopify configuration deployment. `npm run deploy` publishes app configuration and extensions to Shopify; it does not host the web process, worker or database.

### Optional HTTPS Compose stack

The repository includes `docker-compose.https.yml` and `deploy/Caddyfile`. Set `APP_DOMAIN` to the real app hostname and `SHOPIFY_APP_URL` to its matching HTTPS URL. Configure the reviewed `PUBLIC_PUBLISHER_NAME` and `PUBLIC_SUPPORT_EMAIL` values described in [public pages](PUBLIC-PAGES.md). Point the hostname's DNS at the server; only publish public TCP ports 80/443, restrict SSH to approved operator addresses, and keep PostgreSQL and port 3000 private.

```sh
docker compose --env-file .env -f docker-compose.yml -f docker-compose.https.yml config --quiet
docker compose --env-file .env -f docker-compose.yml -f docker-compose.https.yml build
docker compose --env-file .env -f docker-compose.yml -f docker-compose.https.yml up -d --wait
docker compose --env-file .env -f docker-compose.yml -f docker-compose.https.yml ps
```

Caddy waits for healthy web, proxies to the internal web service and persists certificate state in `caddy_data` and `caddy_config`. Do not use `down -v`, which deletes persistent database, preview and certificate volumes. Test the real HTTPS health URL, migrations, storage permissions, restart behavior and certificate persistence before accepting traffic. These files have not been executed on a Docker host yet. See [Caddy Docker deployment](https://caddyserver.com/docs/running#docker-compose) and [automatic HTTPS](https://caddyserver.com/docs/automatic-https).

Docker-published ports can bypass UFW rules; use a cloud firewall and verify exposure from outside the host. See [Docker's Ubuntu firewall guidance](https://docs.docker.com/engine/install/ubuntu/). Select database backup retention/location and complete an isolated restore test before release. Do not enable long-retention whole-server snapshots without accounting for temporary photos, prompts and erasure after restore.

## 2. Exercise the hosted application

1. Build the container and start the Compose stack against a separate staging PostgreSQL database. Compose waits for a healthy database, completes the one-shot migration service, and only then starts web and worker. Validate this sequence, restart behavior and signal handling on the selected host.
2. Check HTTPS, `/health`, Shopify embedded navigation, proxy traffic and operator login. `/health` checks the migrated jobs table and private-storage access; the worker has a separate heartbeat health check. Configure alerts for unhealthy services, queue backlog and delayed cleanup; a Docker health status alone does not send an alert or restart an unhealthy process.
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
- Review and publish accessible privacy policy and terms pages with an actual support contact. Cover uploaded photos, generated outputs, usage records, tickets, subprocessors, OpenAI retention and deletion/backup behavior accurately. Draft public pages require the owner's publisher/support identity and review of unresolved retention and backup decisions before release.
- Connect every privacy/support link to a working public destination. Set support hours and a response process; tickets currently have no external email notifications.
- Verify genuine signed privacy/uninstall webhooks, invalid signatures and repeat delivery. The required `customers/data_request`, `customers/redact` and `shop/redact` subscriptions are configured; that is implementation evidence, not a completed live-delivery test. See [Shopify privacy compliance](https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance).
- Manual shop-domain installation/login forms have been removed. Public entry pages now use Shopify-owned installation/open-app entry points and forward Shopify context to authenticated `/app`. Verify redirect, immediate authentication and reinstall behavior on the hosted app.
- Add production error, queue, cleanup and billing alerts. Record incident, recovery and secret-rotation procedures. Operator totals are internal estimates, not payout confirmation.
- Public distribution is selected and the app remains Draft. The Partner Dashboard currently redirects Manage submission to App Store registration, which requires the owner to confirm business type and associated developer accounts and accept the relevant agreement. Shopify documents a [USD 19 one-time registration fee](https://shopify.dev/docs/apps/launch/distribution/revenue-share) where applicable; no registration or charge has been submitted. Complete registration, listing, pricing, app icon/screenshots, reviewer access and testing instructions. Supply enough access for review of paid features and image generation without exposing production secrets.
- Deploy the verified production configuration/extensions, test the deployed app, and submit through Shopify's review flow. Hosting and submission are separate milestones; only Shopify can approve the listing. See [submission instructions](https://shopify.dev/docs/apps/launch/app-store-review/submit-app-for-review).

## Evidence already available

- The release-preparation update passed 108 automated tests, TypeScript, ESLint and the production build. Its rebuilt local `/privacy`, `/terms` and `/support` routes returned 200 with explicit draft labels, `no-store` and `noindex` headers; `/health` returned 200. Production pages are gated on real publisher/support configuration. Docker, PostgreSQL, TLS and live merchant billing remain unverified.
- The appearance/branding update passed 94 automated tests, TypeScript, ESLint and production build. Its extension passed Shopify AI Toolkit full-theme validation with no findings. Use the current GitHub Actions result for the published commit. The separate Polaris validator could not run because its bundled type catalog was missing; application TypeScript checks passed.
- SQLite transactions, storage cleanup, provider contracts, usage limits, idempotency, billing transport, encrypted Shopify sessions and worker configuration have automated coverage. PostgreSQL schemas validate, but a live database deployment still needs verification.
- Merchant/operator demo flows were checked at desktop and 375px width. Local fixtures are labeled and make no paid AI or Shopify billing calls.
- The app is registered under **Shenoda Nashed** and installed on `scene-studio-development.myshopify.com`. Earlier Shopify development checks covered the embedded overview, encrypted sessions, draft theme block, signed proxy catalog and selected variant/quantity cart addition. No checkout was submitted.
- The updated local preview was checked for live appearance changes, split/stacked layout, selection, route remount and 320px CSS-width mobile layout without horizontal overflow. Prior live Shopify checks predate this update; updated-theme acceptance, OpenAI output quality, actual billing charges and production readiness remain unverified.

## Local App Store pre-submission review

The Shopify AI Toolkit's canonical review requirements were fetched with `shopify doc fetch` on 2026-10-14. This is a review of the locally checkable subset; Shopify reviews additional requirements at submission time. It is not approval or a production certification.

- Likely passing: 28.
- Likely failing: 1.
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

Requirement **2.3.1** was rechecked after replacing both template entry forms: public visitors receive Shopify-owned open/install links, signed query bytes are forwarded to `/app`, and legacy manual login submissions return HTTP 405. Five focused tests pass; final hosted installation remains part of the live checks above.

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
