# Launch Scene Studio

## Current checkpoint â€” 16 October 2026

Production web and worker run release **`8b1d5b2`** on `https://scene-studio.online`; both are healthy and that release passed GitHub CI. Shopify App Pricing is enabled, with `SHOPIFY_PRICING_ENABLED=true` and `SHOPIFY_FIXED_USAGE_BILLING_ENABLED=true` on both services. `DEMO_MODE=false` and `SHOPIFY_NO_CHARGE_TESTING=false` remain enforced.

Public pricing is Trial **USD 0 / 10 images**, Starter **USD 19 / 100 images**, Growth **USD 49 / 400 images**, and Scale **USD 149 / 1,500 images** per monthly cycle. Extra images cost USD 0.20 / 0.15 / 0.10 respectively. Paid plans use the fixed `extra_image_cost` meter at USD 1 per reported charge unit; the app applies allowances and records exact decimal extra-image charges. Earlier charges and in-flight maximum quotes are not repriced by a later plan change. See [current billing implementation](BILLING.md) and [acceptance evidence](BILLING-ACCEPTANCE.md).

Eligible zero-price development contracts require a fresh authenticated Shopify shop GID/domain match and `partnerDevelopment:true`; there is no environment-only production bypass. The live canonical Scale development contract passed that verification. The existing custom allowance was preserved. A real preview completed successfully and advanced its usage from **6 to 7 images**; private-image access checks and the storefront cart flow passed.

The [public reviewer walkthrough](https://scene-studio.online/review/walkthrough-20261016/) is live: its four file hashes, MIME types, video byte ranges, missing-path 404s and application health were verified. Browser playback, the 180-second duration, 1600 x 900 video and English captions passed. Its persistent media must survive deployments and server migration; follow [reviewer media preservation](REVIEWER-MEDIA.md).

Shopify confirmed **Submitted** on **16 October 2026**, acknowledged receipt, and is assigning a reviewer. Review messages go to `elagaipy@gmail.com`. The app is **pending Shopify approval and is not yet published**. The verified visibility setting makes the listing discoverable in search and recommendations when it is published. No fee or new agreement gate appeared during this submission. No-charge development tests do not prove real-money invoices or proration; fresh uninstall/reinstall acceptance on the final release remains unverified. Keep those limitations separate from the successful preview, pricing activation, review-media checks and confirmed submission.

## Historical checkpoint â€” 14 October 2026 (superseded)

**All material below is retained as historical evidence, including later annotations. Its statements about the current release, disabled pricing, incomplete landing/demo work and launch blockers are superseded by the checkpoint above. Do not treat these old status statements as the current deployment or repeat old rollout steps without checking the live state.**

Reviewed on 2026-10-14. Scene Studio's web service is publicly reachable at `https://scene-studio.online`. Hosting the service does not publish the Shopify app or complete Shopify App Store review.

### The next practical step

Finish hosted installation, authentication and billing acceptance checks. Production web/worker release `e0a2fc1` is deployed, including the first-install concurrency fix, billing-hold claim serialization and request-query log redaction. Its source passed 111 automated tests, TypeScript, ESLint and a production build; all 12 isolated PostgreSQL acceptance gates passed with zero provider or billing calls. Request-query redaction was also verified. These results do not complete Shopify installation or live image/billing acceptance.

Shopify configuration/extensions version `scene-studio-prod-2454946e9cd0` (ID `1167259435009`) is active on the production domain, and the old development preview was cleaned up. Shopify configuration release and web/worker deployment are separate. The owner approved and provisioned a DigitalOcean Basic Droplet in London on 2026-10-14 with 2 GB RAM, 2 vCPUs and 60 GB storage at USD 18/month before taxes, with no paid add-ons. The production PostgreSQL database, migrations, Node.js web process and background worker are healthy; host-loopback `/health` returns `ok`. Web and worker share persistent private storage.

Both authoritative GoDaddy ns15/ns16 nameservers now return only `178.62.67.242` and no AAAA record. Google and Cloudflare public resolvers now also return only the server address. Caddy obtained a Let's Encrypt certificate during the initial `fc20992` release and continues to serve the production hostname. Public requests using normal DNS and certificate validation passed. The publisher identity is **Shenoda Nashed**. On 2026-10-15, the owner approved `elagaipy@gmail.com` for public support and Shopify review messages because `support@scene-studio.online` has not been created. Update production `PUBLIC_SUPPORT_EMAIL` to this approved Gmail address and verify the hosted pages; the older deployment used the uncreated domain mailbox. Public policy pages remain subject to owner review of their content and retention decisions.

The new Scene Studio logo has been saved in Shopify. The branded public landing page and `/demo` sample walkthrough are being prepared for release and are not yet recorded as live at this checkpoint. The sample walkthrough uses a prepared illustration and makes no generation or billing requests. It is separate from the development Shopify storefront and from App Store publication.

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) hosts static content. The private GitHub repository stores this app's source and runs CI; it does not provide the required application server, database or durable worker.

### 1. Prepare staging and production

- Choose separate staging and production databases, credentials and Shopify app configurations. Preserve a development configuration so a later `shopify app dev` tunnel cannot replace production URLs.
- HTTPS is active. The production `shopify.app.toml` uses the actual application URL and OAuth callback with `automatically_update_urls_on_dev=false`; Shopify CLI 4.9.3 returned `valid:true` with no issues. Version `scene-studio-prod-2454946e9cd0` (ID `1167259435009`) is active in Shopify. The old Shopify app-dev process tree was stopped and its development preview was cleaned up; the separate local preview remains available.
- Production secrets have been transferred privately to the host's `.env` with mode `0600`; the operator password hash was saved and validated. Use `.env.example` as the key inventory for future changes. Do not commit `.env` or paste secrets into logs, tickets or chat.
- Set `NODE_ENV=production`, `DEMO_MODE=false` and `SHOPIFY_NO_CHARGE_TESTING=false` for production. Use the real app credentials, Partner organization/app IDs and Partner token; stable `SESSION_ENCRYPTION_KEY`, `STOREFRONT_SESSION_SECRET` and `OPERATOR_SESSION_SECRET`; an operator password hash; and the selected OpenAI key/model. See [private setup](SETUP-KEYS.md).
- Configure `DATABASE_URL` for PostgreSQL and a persistent `PRIVATE_STORAGE_PATH` shared by web and worker. With the supplied Compose stack, also set a strong `POSTGRES_PASSWORD`; the container entrypoint safely URL-encodes it when constructing the internal connection URL.
- Keep the database private. Encrypt and back up database data, and test restore. Exclude temporary photo/preview storage from backups or enforce the same documented deletion policy on those backups.
- Begin with one web instance and one worker. Subscription verification currently uses a per-process Partner API limiter; additional replicas need coordinated rate limiting and verified storage semantics.

Shopify's [deployment guide](https://shopify.dev/docs/apps/launch/deployment/deploy-to-hosting-service) separates hosted application deployment from Shopify configuration deployment. `npm run deploy` publishes app configuration and extensions to Shopify; it does not host the web process, worker or database.

#### Optional HTTPS Compose stack

The live Shopify reviewer walkthrough uses an exact-file Caddy route and persistent media outside the app image. Follow [reviewer media preservation and recovery](REVIEWER-MEDIA.md) when deploying or moving servers.

The repository includes `docker-compose.https.yml` and `deploy/Caddyfile`. Set `APP_DOMAIN` to the real app hostname and `SHOPIFY_APP_URL` to its matching HTTPS URL. Configure the reviewed `PUBLIC_PUBLISHER_NAME` and `PUBLIC_SUPPORT_EMAIL` values described in [public pages](PUBLIC-PAGES.md). Point the hostname's DNS at the server; only publish public TCP ports 80/443, restrict SSH to approved operator addresses, and keep PostgreSQL and port 3000 private.

```sh
docker compose --env-file .env -f docker-compose.yml -f docker-compose.https.yml config --quiet
docker compose --env-file .env -f docker-compose.yml -f docker-compose.https.yml build
docker compose --env-file .env -f docker-compose.yml -f docker-compose.https.yml up -d --wait
docker compose --env-file .env -f docker-compose.yml -f docker-compose.https.yml ps
```

Caddy waits for healthy web, proxies to the internal web service and stores certificate state in `caddy_data` and `caddy_config`. Do not use `down -v`, which deletes persistent database, preview and certificate volumes. The base Docker stack and HTTPS proxy are active; Let's Encrypt issuance and public HTTPS health checks passed. Certificate persistence across proxy recreation and renewal still need verification. See [Caddy Docker deployment](https://caddyserver.com/docs/running#docker-compose) and [automatic HTTPS](https://caddyserver.com/docs/automatic-https).

Docker-published ports can bypass UFW rules; use a cloud firewall and verify exposure from outside the host. See [Docker's Ubuntu firewall guidance](https://docs.docker.com/engine/install/ubuntu/). A fixture-only database dump/restore passed. Production backup scheduling, retention, location and recovery from an operational backup still require configuration and verification. Do not enable long-retention whole-server snapshots without accounting for temporary photos, prompts and erasure after restore.

### 2. Exercise the hosted application

1. Production web and worker now run release `e0a2fc1`. Initial isolated staging verified healthy PostgreSQL, one-shot migrations before web/worker readiness, private storage permissions, graceful restarts and shared-file persistence. Production database/migration/web/worker startup and host-loopback health also passed. Repeat relevant checks after deployment changes.
2. Public HTTPS and `/health` passed. The hosted Shopify overview opens after refresh. The first-install Prisma `P2002` domain race was reproduced deterministically, fixed and deployed; concurrent first-install calls passed against real isolated PostgreSQL. Repeat the actual Shopify fresh-install and embedded-navigation checks, since the database gate does not exercise Shopify authentication. Signed proxy traffic and authenticated operator login still need hosted acceptance. The unauthenticated `/operator` request redirects to `/operator/login`, which does not establish a successful login. `/health` checks the migrated jobs table and private-storage access; the worker has a separate heartbeat health check. Configure alerts for unhealthy services, queue backlog and delayed cleanup; a Docker health status alone does not send an alert or restart an unhealthy process.
3. All 12 core acceptance gates passed against real isolated PostgreSQL after the fixes, including concurrent first install, atomic quota reservation, duplicate-request idempotency, completion-once accounting, definitive/uncertain failure recovery and claim serialization against a committed billing hold. The earlier `2454946` baseline passed ten and failed two; the final run verified both regressions. The fixture made zero provider or billing calls. SQLite tests do not substitute for these PostgreSQL checks.
4. Confirm private images cannot be fetched without the correct merchant session or shopper capability, become inaccessible at expiry and are physically removed by the worker. Verify cleanup after crashes, redaction and uninstall.
5. Install through Shopify, then test refresh/expiry, cancellation, uninstall and reinstall. Test the app in Shopify admin with third-party cookies blocked.

### 3. Finish billing and one controlled image test

- Finalize the proposed prices and allowances against measured provider and hosting costs. Configure Shopify App Pricing, exact recurring item handles and the case-sensitive `image_generated` usage meter as described in [billing setup](BILLING.md).
- Pricing diagnosis on 14 October 2026: the server used Dev Dashboard organization ID `128988233` instead of Partner organization ID `2131369`. The same existing Partner credential returned HTTP 200 and `activeSubscription: null` with the correct ID. Shopify App Pricing setup remains gated by App Store registration; no plan is active. Keep `SHOPIFY_PRICING_ENABLED=false` until real plans and their hosted selection page are verified. The plan-page patch separates link availability from entitlement synchronization and distinguishes setup-pending, unverified, and no-subscription states.
- Test plan selection, decline, free/trial allowance, paid entitlement, cancellation, expired/frozen status, billing-period rollover and reinstall. The development app and `scene-studio-development.myshopify.com` belong to the same Partner organization; use its explicitly allowlisted no-charge configuration and confirm the Shopify approval screen shows zero charges.
- A read-only OpenAI GET for the configured model returned `200`, confirming model access for the configured key. No image was generated. Run a consented image test and reconcile one accessible delivered image with one local usage entry and one immutable App Events record. Provider API usage can cost money even when Shopify billing is in no-charge test mode.
- Inspect Shopify App Billing Event validation logs and authoritative subscription usage. An accepted event response alone is not confirmation of a merchant charge.
- **Resolve same-cycle paid plan changes before charging public merchants.** The current safety mechanism pauses generation when a verified paid plan changes within a cycle that already has usage. There is no completed self-service reconciliation workflow; operator re-check cannot override the hold. Verify a supported upgrade/downgrade strategy and historical usage allocation with Shopify evidence. Do not promise seamless upgrades until it works.

[Shopify App Pricing](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing) supports recurring/usage plans and no-charge development testing. Configure and verify the actual account plans; local demo plan changes are simulations.

### 4. Verify the updated theme block

Follow [theme compatibility and customization](THEME-COMPATIBILITY.md). Test the updated block in draft Horizon and Dawn themes and the merchant's actual theme, including narrow placements, mobile, editor reloads, multiple block instances, custom colors and locale-aware cart behavior. Only list specific themes as tested after recording evidence.

The zero-price tier requires Powered by attribution. Verified paid entitlement can hide it. Leave `SHOPIFY_APP_STORE_URL` empty until the real listing is published, then configure that HTTPS listing URL on the server. Before publication the attribution is plain text, not a placeholder App Store link.

Measure storefront/admin performance and complete keyboard, screen-reader, contrast, zoom and mobile checks in Shopify's actual host environment. A smaller asset or a passing build does not establish a Lighthouse or accessibility score.

### 5. Prepare the App Store submission

- The new Scene Studio logo has been saved in Shopify; the publisher is Shenoda Nashed. Verify the branded landing page and sample demo after their separate web release, then finish listing screenshots and reviewer materials.
- The public privacy, terms and support pages return `200` over verified HTTPS with the configured publisher/support identity. Complete owner review of uploaded photos, generated outputs, usage records, tickets, subprocessors, OpenAI retention and deletion/backup disclosures before release; accessibility of these pages does not resolve the remaining retention and backup decisions.
- Connect every privacy/support link to a working public destination. Set support hours and a response process; tickets currently have no external email notifications.
- Verify genuine signed privacy/uninstall webhooks, invalid signatures and repeat delivery. The required `customers/data_request`, `customers/redact` and `shop/redact` subscriptions are configured; that is implementation evidence, not a completed live-delivery test. See [Shopify privacy compliance](https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance).
- Manual shop-domain installation/login forms have been removed. Public entry pages now use Shopify-owned installation/open-app entry points and forward Shopify context to authenticated `/app`. Verify redirect, immediate authentication and reinstall behavior on the hosted app.
- Add production error, queue, cleanup and billing alerts. Record incident, recovery and secret-rotation procedures. Operator totals are internal estimates, not payout confirmation.
- Public distribution is selected and the app remains Draft. The Partner Dashboard currently redirects Manage submission to App Store registration, which requires the owner to confirm business type and associated developer accounts and accept the relevant agreement. Shopify documents a [USD 19 one-time registration fee](https://shopify.dev/docs/apps/launch/distribution/revenue-share) where applicable; no registration or charge has been submitted. Complete registration, listing, pricing, app icon/screenshots, reviewer access and testing instructions. Supply enough access for review of paid features and image generation without exposing production secrets.
- Validate the active production configuration/extensions and current web release, then complete the remaining acceptance checks before submitting through Shopify's review flow. Hosting, configuration release and submission are separate milestones; only Shopify can approve the listing. See [submission instructions](https://shopify.dev/docs/apps/launch/app-store-review/submit-app-for-review).

### Evidence already available

- GitHub commit `2454946e9cd0ac9f85981cbf47971249064f37f6` passed CI with 110 automated tests, TypeScript, ESLint and a production build. Its production Shopify configuration/extensions are active as `scene-studio-prod-2454946e9cd0` (ID `1167259435009`). The source preserves widget preferences during a billing hold; previously disabled records are not automatically re-enabled. Server rollout remains separate from the Shopify configuration release.
- Production release `e0a2fc1` addresses the reproduced first-install uniqueness race and serializes worker claims against billing/pause changes. It passed 111 automated tests, TypeScript, ESLint and a production build. The final real-PostgreSQL fixture run passed all 12 acceptance gates with zero provider or billing calls. Request-query redaction was verified, including signed Shopify query data. These checks do not prove OpenAI image delivery, merchant charges or Shopify install/reinstall acceptance.
- The new logo has been saved in Shopify. The landing page and public `/demo` are in release preparation, not yet confirmed live. The demo passed isolated browser checks for hotspots, keyboard radio selection, step/back/restart behavior, focus transfer, prepared-image disclosure and zero interaction fetch/XHR requests. No horizontal overflow was found at 320, 375 and 768 pixels; desktop and mobile screenshots were inspected. Integrated production routing, metadata, headers and styling still need release verification.

- The release-preparation update passed 108 automated tests, TypeScript, ESLint and the production build; these CI results are unchanged. Its rebuilt local `/privacy`, `/terms` and `/support` routes returned 200 with explicit draft labels, `no-store` and `noindex` headers; `/health` returned 200. Production pages are gated on real publisher/support configuration. Hosted OAuth and live merchant billing remain unverified.
- The host built `scene-studio:fc20992`. An isolated fixture project passed PostgreSQL migrations, web/worker health, worker-to-web HTTP, nonroot private-volume permissions, fresh heartbeat, graceful restart persistence, transaction rollback and custom-format dump/restore into a separate fixture database. Runtime outbound access was blocked; fixture containers were stopped and their volumes retained afterward.
- The production `.env` was transferred privately with mode `0600`, including a validated operator hash. Production database/migrations/web/worker are healthy and host-loopback `/health` returns `ok`. A read-only configured-model request to OpenAI returned `200`; no image-generation or live billing evidence is implied.
- Caddy activated the exact `fc20992` release and obtained a Let's Encrypt certificate. Public curl checks using normal DNS with certificate verification enabled returned `200` and `ssl_verify_result=0` for `/health`, `/`, `/privacy`, `/terms` and `/support`; `/operator` returned `302` to `/operator/login`, and HTTP `/health` returned `308` to HTTPS. The live homepage loaded in the browser without warnings; the deployment-workspace screenshot is `outputs/scene-studio-live.jpg`.
- The production application URL/callback and disabled automatic dev-URL updates passed Shopify CLI 4.9.3 configuration validation (`valid:true`, `issues:[]`) and were released in active version `scene-studio-prod-2454946e9cd0` (ID `1167259435009`). The old app-dev process tree was stopped and the development preview was cleaned up. The hosted overview opens after refresh; fresh-install reliability and live billing acceptance remain incomplete.
- The appearance/branding update passed 94 automated tests, TypeScript, ESLint and production build. Its extension passed Shopify AI Toolkit full-theme validation with no findings. Use the current GitHub Actions result for the published commit. The separate Polaris validator could not run because its bundled type catalog was missing; application TypeScript checks passed.
- SQLite transactions, storage cleanup, provider contracts, usage limits, idempotency, billing transport, encrypted Shopify sessions and worker configuration have automated coverage. PostgreSQL deployment, basic transaction rollback and fixture restore are verified. The deterministic baseline on image `2454946` reproduced two defects: eight blocked first-install inserts followed by five successes and seven `P2002` errors, and a running job claimed after a billing hold had committed. Both were fixed and their gates passed in the final 12/12 real-PostgreSQL run before deployment of `e0a2fc1`. No real image-provider or billing-delivery call was made by the fixture.
- Merchant/operator demo flows were checked at desktop and 375px width. Local fixtures are labeled and make no paid AI or Shopify billing calls.
- The app is registered under **Shenoda Nashed** and installed on `scene-studio-development.myshopify.com`. Earlier Shopify development checks covered the embedded overview, encrypted sessions, draft theme block, signed proxy catalog and selected variant/quantity cart addition. No checkout was submitted.
- The updated local preview was checked for live appearance changes, split/stacked layout, selection, route remount and 320px CSS-width mobile layout without horizontal overflow. Prior live Shopify checks predate this update; updated-theme acceptance, OpenAI output quality, actual billing charges and production readiness remain unverified.

### Local App Store pre-submission review

The Shopify AI Toolkit's canonical review requirements were fetched with `shopify doc fetch` on 2026-10-14. This is a review of the locally checkable subset with the subsequent hosted TLS check included; Shopify reviews additional requirements at submission time. It is not approval or a production certification.

- Likely passing: 29.
- Likely failing: 1.
- Needs review: 4.
- Conditional/opt-in groups skipped: 9.

#### Requirements that need review

- **1.2.2 Implement Shopify App Pricing correctly.** Hosted pricing redirects, Partner subscription verification and idempotent usage events exist. Live accept/decline, billing-event validation, actual totals and reinstall subscription approval have not been verified.
- **2.3.3 Redirect to the app UI after installation.** Managed authentication and embedded app routing exist and worked in an earlier development install. Verify a fresh install on the final hosted URL.
- **2.3.4 Require authentication after reinstall.** Token/session deletion and shop reactivation logic exist. Verify genuine uninstall, token invalidation, reinstall and current billing status end to end.
- **5.1.5 Make collected shopper data accessible to the merchant.** The merchant Studio shows recent generated outputs/status during retention, while original photos are held privately and expire. Confirm that the data visibility/export approach and disclosed short retention satisfy the requirement without exposing other shoppers' data.

Requirement **3.1.1 Use valid TLS** moved from needs review to likely passing after Let's Encrypt issuance and successful public certificate-validated requests to the actual app hostname. Production Shopify configuration is now released; fresh-install reliability and end-to-end hosted acceptance remain separate gates.

#### Requirements that are likely failing

- **1.2.3 Allow pricing plan changes.** Plan selection is self-service, but a same-cycle paid-plan change with existing usage currently disables generation until a new verified cycle or a reconciliation procedure that has not been completed. Resolve this before public paid use.

Requirement **2.3.1** was rechecked after replacing both template entry forms: public visitors receive Shopify-owned open/install links, signed query bytes are forwarded to `/app`, and legacy manual login submissions return HTTP 405. Five focused tests pass; final hosted installation remains part of the live checks above.

#### Skipped groups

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
