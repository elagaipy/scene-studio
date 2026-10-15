# Public privacy, terms and support pages

The app provides `/privacy`, `/terms` and `/support` without requiring a Shopify session. The landing page links to all three. Merchant settings link to the privacy notice and terms; support tickets remain protected by Shopify authentication at `/app/support`.

These pages are factual drafts for the publisher to review before release. They do not establish that the operator meets every legal requirement in each market. No business address, jurisdiction, response-time guarantee, refund policy or verified data-residency claim has been invented.

## Configuration and release gate

Set these public values in the deployment environment after reviewing the drafts:

- `PUBLIC_PUBLISHER_NAME`: the actual person or legal business providing the app.
- `PUBLIC_SUPPORT_EMAIL`: a working, monitored, public email address. Enter one address, without `mailto:`, query parameters or display-name brackets. Reserved example/test domains are rejected.

If either value is missing or invalid, all three pages return HTTP 503, `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`. They show an unavailable notice and do not expose a partial identity or policy. Localhost/127.0.0.1 with non-production demo mode can show the draft without publishing a made-up identity. Both configured values allow the content to render; this is an identity check, not legal approval or verification that the mailbox works.

`scripts/public-identity.mjs` exports the dependency-free `publicIdentity(environment)` validator for both the server and production preflight. Use its `configured` boolean for the combined gate; `publisherName` and `supportEmail` are each null when invalid. The helper never reads `.env` and returns only public fields.

Use the hosted `/privacy` URL in the Shopify App Store listing only once it returns 200 with the reviewed notice. Verify the support mailbox by receiving a real test message; the app's public support page does not send messages or create tickets. In-app tickets are stored and answered in the dashboard, with no email notifications currently implemented.

## Approved public contact

On 2026-10-15, the publisher approved `elagaipy@gmail.com` as the temporary public support and Shopify review contact. `support@scene-studio.online` is not yet an active mailbox. Set production `PUBLIC_SUPPORT_EMAIL=elagaipy@gmail.com` and verify the live public pages after deployment; changing this document or `.env.example` alone does not change the hosted configuration.

## Actual retention and access behavior

- Shopper/merchant previews expire 15 minutes after request creation. Access checks reject expired files. The worker deletes originals after processing and removes expired source/output files, prompt text and product-selection input. An outage can delay this physical deletion. Jobs running beyond expiry are handled by worker completion/stale-job recovery rather than deleted while running.
- Status, style, timestamps, identifiers and usage/billing records survive preview cleanup. Store settings, tickets, usage and audit records have no automatic age-based retention limit in the current app.
- Uninstall removes Shopify sessions and image content. The later verified `shop/redact` webhook deletes the shop and its related database records. The handler writes a minimal new delivery receipt afterward, including shop domain, topic, webhook ID and timestamp. This is not a claim of complete removal from every system.
- Customer privacy webhook handlers acknowledge Shopify requests, but anonymous scene requests are not indexed by Shopify customer ID/email. A manual request workflow needs the store and approximate request time or job reference. Do not promise automatic retrieval of a shopper's photos from their email alone.
- The store's authenticated merchant can view generated previews during their lifetime. Original uploads are not a merchant gallery. The app operator can manage all stores, aggregate usage and support tickets.
- Selected product images, titles/quantities, descriptions, dimensions and optional uploaded photos are sent to OpenAI. There is no verified Zero Data Retention configuration. OpenAI's default API handling includes separate abuse-monitoring retention, described in the public notice and its official source.

## Publisher decisions still required

1. Confirm the public legal identity and monitored privacy/support email. Determine whether the applicable markets also require an address, representative, specific rights language or other disclosures; add those from actual facts.
2. Select and disclose the production host, region, subprocessors and transfer arrangements. Set finite access-log, database-backup and private-volume snapshot retention. Confirm backups do not undermine the photo-retention promise, and rehearse erasure after restore. These are hosting decisions; the app cannot enforce them itself.
3. Approve a retention period and deletion process for inactive accounts, tickets, usage, audit and webhook delivery records. Current behavior keeps them until applicable deletion/uninstall redaction paths; a desired timed policy requires corresponding implementation and tests before the notice promises it.
4. Decide whether to remove or pseudonymize the residual `shop/redact` delivery receipt. It currently includes the shop domain. Ensure verified erasure requests cover all required data, including host logs/backups where applicable.
5. Define who handles privacy requests, how identity is verified, how records are located for anonymous shoppers, and how requests are tracked to completion. Exercise real mandatory Shopify webhooks. Shopify requires compliance actions within 30 days unless a legal retention obligation prevents redaction; acknowledging a webhook alone does not prove the requested action is complete. [Shopify privacy law compliance](https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance)
6. Review billing/refund/cancellation wording against the actual Shopify plan setup, and decide any service commitments and applicable contract terms. No SLA, jurisdiction, liability cap or bespoke refund commitment is assumed by the draft.
7. Review OpenAI account data controls and contracts. Its API data is not used for model training by default; abuse-monitoring retention can extend beyond Scene Studio's 15-minute window. Do not claim the app's own deletion also deletes provider records. [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)

## Verification

`tests/public-info.test.ts` checks missing/partial identity, malformed email/header injection, reserved placeholders, safe mail links, public-only returned data, production HTTP 503 and the loopback-only demo exception. Test all three public URLs on the hosted build before submitting the app, and follow every link from outside Shopify as well as from the embedded app.
