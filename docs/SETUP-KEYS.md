# Connect Scene Studio privately

Scene Studio is registered under **Shenoda Nashed** and installed on **scene-studio-development.myshopify.com**. Its merchant and operator dashboards, styling block and usage system are implemented. Live OpenAI generation and Shopify billing still need account setup and verification.

## 1. Add your OpenAI key

1. Open [OpenAI API keys](https://platform.openai.com/api-keys), select the project you want to use, and create a project API key. Follow the [official quickstart](https://developers.openai.com/api/docs/quickstart).
2. Ensure the project's API billing and image-model access are available. GPT Image access may require organization verification, as described in the [image generation guide](https://developers.openai.com/api/docs/guides/image-generation).
3. In this app's existing private `.env` file, paste the key after `OPENAI_API_KEY=`. The current model and medium-quality setting are already filled in. Keep the actual key out of chat and GitHub.

```dotenv
OPENAI_API_KEY=PASTE_YOUR_KEY_HERE
OPENAI_IMAGE_MODEL=gpt-image-2.5-sunburst
OPENAI_IMAGE_QUALITY=medium
```

Do not replace the entire existing `.env` file. It already contains this app's Shopify credentials, organization/app identifiers and generated encryption/session secrets. Preserve those values so installed sessions remain usable. This file is ignored by Git and excluded from the source ZIP.

## 2. Add the Shopify Partner token

1. Sign into [Partner Dashboard](https://partners.shopify.com/) and select **Shenoda Nashed**.
2. As the organization owner, open **Settings → Partner API clients → Manage Partner API clients** and create a dedicated client for Scene Studio.
3. Enable **Manage apps**. The app does not need financial, theme or job permissions. Copy the token directly into `SHOPIFY_PARTNER_ACCESS_TOKEN` in the private `.env` file. See [Partner API authentication](https://shopify.dev/docs/api/partner/latest#authentication).

```dotenv
SHOPIFY_PARTNER_ACCESS_TOKEN=PASTE_YOUR_PARTNER_TOKEN_HERE
```

This token verifies subscriptions. Image-usage reporting obtains its own App Events token using the Shopify app credentials already saved locally. You do not need to create a separate App Events token. [App Events authentication](https://shopify.dev/docs/api/app-events/latest)

## 3. Configure development pricing

Open Scene Studio's listing pricing configuration in **Partner Dashboard → App distribution → All apps → Scene Studio → Distribution → Manage listing**, choose the listing language, then **Pricing content → Manage**. Opt into **Shopify App Pricing** and configure monthly plans. App credentials are managed in Dev Dashboard; pricing is configured in Partner Dashboard. [Official pricing setup](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing#opt-in-to-shopify-app-pricing)

Use the draft prices in [README](../README.md) only after deciding they fit your costs. Each paid plan must use the case-sensitive `image_generated` meter with graduated pricing: its included images at zero unit cost, then the plan's additional-image rate, with zero flat tier fees. The actual recurring item handles must match the `SHOPIFY_PLAN_*_HANDLE` settings; a display name is not always the item handle. See [detailed billing configuration](BILLING.md).

For this same-organization development store, Shopify offers no-charge plan testing. Verify that Shopify's approval screen shows zero charges. Enable the app's explicit development-only allowance:

```dotenv
DEMO_MODE=false
SHOPIFY_NO_CHARGE_TESTING=true
SHOPIFY_TEST_STORE_DOMAINS=scene-studio-development.myshopify.com
```

Never enable that allowance for production. OpenAI image requests can still use paid API credits even when Shopify plan testing is free. [Shopify pricing tests](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing#testing)

## 4. Create your operator dashboard password

`OPERATOR_PASSWORD_HASH` is generated locally from a password you choose. It is not supplied by Shopify or OpenAI. Open PowerShell in the app folder and run:

```powershell
cd 'D:\schema.sql\Scene Studio'
$env:NEW_OPERATOR_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'Operator password (at least 16 characters)' -AsSecureString)).Password
try { npm run hash-password } finally { Remove-Item Env:\NEW_OPERATOR_PASSWORD -ErrorAction SilentlyContinue }
```

Copy the final `salt:hash` output into the existing private `.env` file after `OPERATOR_PASSWORD_HASH=`. Enter your chosen original password when signing into `/operator/login`; do not enter the hash there. Keep the password and hash out of chat and GitHub. Restart the app after saving `.env`. The local demo has separate authentication behavior; use the configured password for the live app.

## 5. Configure the Powered by destination after publication

The storefront attribution is required for the zero-price Free/trial tier. A verified paid plan can hide it through the block's branding control. The destination is configured once by the app operator, not separately by each merchant.

Leave `SHOPIFY_APP_STORE_URL` empty while the listing is unpublished. The block displays plain attribution text. Once Shopify publishes the real listing, add its HTTPS URL on `apps.shopify.com` to the hosting provider's environment settings under `SHOPIFY_APP_STORE_URL` and restart the web process. Do not guess a listing slug or link to an unrelated app. This URL is public configuration, not an API secret.

See [theme block customization](THEME-COMPATIBILITY.md) for appearance controls, branding rules and compatibility checks.

## 6. Verify the live integration

After saving the private configuration, restart Shopify development preview and the live worker in separate terminals from this app folder:

```powershell
npm run dev -- --store scene-studio-development.myshopify.com
```

```powershell
npm run worker
```

Select a test plan in the embedded app, confirm authoritative subscription verification, then enable the widget for a controlled image test. The compiled local demo remains separate and never makes AI or billing calls. Tell Codex that the keys are configured; do not send their values. A live image test should verify one delivered image, one ledger entry and one immutable metering event. Check **Dev Dashboard → Logs → App Billing Event** for event validation; API acceptance alone is not billing confirmation. [Billing-event validation](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing/subscription-billing/setup-usage-charges#step-3-validate-events-in-the-dev-dashboard)

## 7. GitHub and production hosting

The source is in the private [elagaipy/scene-studio repository](https://github.com/elagaipy/scene-studio), with `.github/workflows/ci.yml` for checks. Keep `.env`, databases, storage and generated directories excluded, and store deployment credentials in your hosting provider's private environment settings.

GitHub Pages serves static sites. This app requires a running web server, durable worker, PostgreSQL and shared private image storage, so it needs separate production hosting. The supplied Docker Compose configuration can run those processes on a Docker-capable server behind HTTPS. It has not been deployed or tested on a live host. [GitHub Pages scope](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

The next step is choosing a host and domain that support the app's web process, worker, PostgreSQL and shared private filesystem. A Docker-capable server matches the supplied Compose layout. Before production, set the final HTTPS app URL and redirects in a separate production Shopify configuration, create the operator password hash using `npm run hash-password`, configure database/storage/secrets, and complete the ordered [launch checklist](LAUNCH.md). Deployment and App Store submission are separate steps; live generation, plan changes, billing, privacy, accessibility and hosting still require verification.
