# Scene Studio

A Shopify public-app implementation inspired by the Cascades AI table-styling workspace. The name is temporary and can be changed before your app listing is submitted.

**Status: working development app, installed and verified in your Shopify development store; not yet production-certified or App Store-ready.** The local demo uses a sample catalog and clearly labeled sample previews. The draft-theme block, signed proxy catalog and selected-variant cart quantities were checked against Shopify. Live OpenAI generation, hosted pricing, metered billing, PostgreSQL and deployment still need integration verification.

## Included

- Theme app block: catalog search, variant and quantity selection, three styling presets, optional table width, photo upload with consent, generation status, expiring preview and add-selection-to-cart flow.
- Embedded merchant app: overview, preview studio, image usage, image and USD extra-usage limits, draft plans, widget toggle and support conversations.
- Private operator dashboard: stores, subscriber status, usage per store and across stores, access pause/resume, audited subscription re-checks, support replies and ticket resolution.
- Shopify managed installation/session authentication, AES-256-GCM encrypted access and refresh tokens, app-proxy verification and signed anonymous shopper capabilities.
- Persistent generation queue, atomic quota reservations, successful-image usage ledger and Shopify App Events outbox with permanent idempotency.
- Privacy/uninstall webhooks, temporary private photo storage, image metadata removal and worker cleanup.

## Local preview

Requires Node.js 22.12 or newer. From this folder:

```powershell
npm ci
npm run demo:setup
npm run dev:local
```

Open http://localhost:3000/app (merchant), http://localhost:3000/operator (operator) and http://localhost:3000/stylist (shopper). The demo binds only to localhost; it makes no OpenAI or Shopify billing calls. Demo plan changes are simulations. Sample usage is deliberately seeded for two stores. Merchant tests and shopper previews share one store's allowance.

The preview uses its own `prisma/demo.sqlite` database and `storage/demo-private` files, separate from Shopify development and production. Demo generation and cleanup accept only the two sample shop domains. The preview is intended for this computer only. Local sample images are illustrations and are not proof of OpenAI output quality.

## Usage rule

One successfully persisted and accessible generated preview counts as one image, independent of the number of selected products. A request reserves one image and its estimated extra-usage cost before the provider runs. Failed requests release the reservation and create no usage event. Duplicate request identifiers cannot consume twice. An unknown provider result holds its reservation for manual review and is never retried automatically. The image generation provider may still charge your account for a result that could not be delivered.

Previews become inaccessible 15 minutes after submission. Private files are removed by the continuously running worker; active jobs and crash recovery use guarded cleanup. Run and monitor the worker continuously. OpenAI's own data retention is separate from your app's storage retention. See its [data controls documentation](https://developers.openai.com/api/docs/guides/your-data) before making privacy claims.

## Draft plans (USD)

| Plan | Monthly base | Included images | Extra successful image |
|---|---:|---:|---:|
| Trial | $0 | 10 total during trial | Unavailable |
| Starter | $19 | 100 | $0.20 |
| Growth | $49 | 400 | $0.15 |
| Scale | $149 | 1,500 | $0.10 |

These are editable proposals. Measure actual OpenAI input/output cost, failure rate, hosting cost and Shopify fees before setting final prices. Extra usage is disabled by default and requires both a sufficient image limit and extra-usage budget. The USD budget covers extra-image usage, not the monthly subscription fee.

New public-app monetization uses Shopify App Pricing configured under your Partner account, Partner API subscription verification and App Events image metering. It is not connected to a live pricing configuration yet. See [billing setup and limitations](docs/BILLING.md), including same-cycle paid plan changes that need reconciliation. An event accepted by Shopify is not confirmation that it was billed.

## Connect to Shopify

For account setup, follow [private API keys, Shopify pricing and GitHub instructions](docs/SETUP-KEYS.md).

Use your own app in your chosen Partner organization and a development store. Scene Studio has been registered and linked under Shenoda Nashed, with development store `scene-studio-development.myshopify.com`. Shopify config validation passed. The app URL still needs the active development tunnel or final hosting URL. Its requested scopes are `read_products` (published catalog and product media) and `write_app_proxy` (signed storefront proxy configuration). No customer/order data scopes or theme write scope are requested.

```powershell
npm run config:link
npm run dev
```

Shopify CLI supplies the app credentials/tunnel for development. Verify the final app URL, OAuth redirects, app proxy and mandatory privacy webhooks in `shopify.app.toml`. The CLI deploy command publishes app configuration/extensions; it does not host this application's web server or worker. App Store submission is separate.

Copy `.env.example` to `.env` for local integration or set secrets on the hosting provider. Never paste API keys into chat, client code, the theme editor or Git. Set the Partner organization/app IDs, Partner API token, OpenAI key/model, stable encryption/session secrets and operator password hash. Keep `SESSION_ENCRYPTION_KEY` as 64 hex characters, stable across web/worker replicas and deploys. Key rotation needs an explicit encrypted-data migration or reauthentication.

For the operator password, set `NEW_OPERATOR_PASSWORD` in your private terminal session and run `npm run hash-password`; save its output as `OPERATOR_PASSWORD_HASH` in server secrets, then remove the temporary environment variable. Use a strong unique password. The production operator session expires after eight hours and uses an HttpOnly Secure SameSite cookie. Add your hosting provider's access protection or SSO for a public operator deployment.

## Hosting

The app needs a web process and a durable worker. A Dockerfile and Docker Compose configuration are supplied as deployment preparation; they have not been exercised against a live Docker/PostgreSQL host. Production startup refuses demo mode, missing settings, a non-HTTPS application URL or a SQLite database.

- Use PostgreSQL with encrypted storage, backups and least-privilege credentials. The production Prisma schema/migration is in `prisma/postgresql/`.
- Run `npm run setup` with the production PostgreSQL `DATABASE_URL` before starting web and worker. Setup chooses the proper schema from the URL.
- Web: `NODE_ENV=production npm run start`. Worker: `NODE_ENV=production npm run worker`.
- Share one private persistent filesystem mount between web and worker. Keep it outside public assets, disable its backups for short-lived previews and apply restrictive ACLs.
- Terminate HTTPS at a trusted reverse proxy. Never expose the database publicly. `/health` checks database availability; it does not verify OpenAI, Shopify billing or worker progress.
- Monitor queued/uncertain generations, blocked billing events, cleanup lag and worker health. The Partner API limiter is per process; multiple replicas require shared rate limiting. The supplied Compose deployment uses one web and one worker.

The source includes no public privacy policy, terms, support email, uptime SLA, production alerting service or finished App Store listing. Prepare these under your own business identity before submission. Full automated retention through backups and cloud object storage is a hosting responsibility.

## Verification

```powershell
npm test
npm run typecheck
npm run lint
npm run build
```

Checks cover concurrent image reservations, retries, successful completion, failed/unknown outcomes, subscription gates, monetary limits, tenant isolation, private storage, cleanup races, pricing/event transport and encrypted Shopify sessions. The local browser flow has also been exercised at desktop and 375px width. Catalog queries validate against Admin API 2026-10; the verified Partner billing query is pinned to 2026-07. Shopify's standalone Polaris helper could not resolve its packaged virtual Preact assets in this Windows environment; project Polaris types and browser behavior were checked instead.

On Windows, stop development watchers before running `npm run typecheck` or `npm run build`, then restart them. Concurrent React Router type generation can contend over generated directories.

To keep the local demo open alongside Shopify CLI without two watchers, build once and use `npm run preview:local`. This serves the compiled app on localhost with the same isolated demo database and worker.

The production dependency audit reported zero vulnerabilities after pinning patched `deepmerge-ts` 8.0.0. The override addresses the [maintainer's recursive-merge advisory](https://github.com/RebeccaStevens/deepmerge-ts/security/advisories/GHSA-ggr8-5vv4-36mx); Prisma schema/configuration validation was checked with the patched package. Re-run the audit before deployment as new advisories may be published.

See [remaining launch checks](docs/LAUNCH.md). A passing build is not approval from Shopify or evidence that live billing works.


