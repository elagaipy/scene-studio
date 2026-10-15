# AI settings

Open https://scene-studio.online/operator/ai and sign in with the admin password and authenticator. The AI settings navigation item is available in the admin sidebar.

## Change preview speed

Choose Fast, Balanced or High detail and save with your current admin password. Fast uses lower detail and smaller output settings; the app loads two product references at a time. Provider traffic, model and scene complexity still affect time. An animated storefront preview shows queued, creating and delivering states without inventing a completion percentage.

## Add or replace a key

1. Choose OpenAI or Google Gemini and an available image model.
2. Choose Add or replace key and enter the key privately in the masked field. A blank field preserves the current key.
3. Enter your admin password and use Check connection to verify model access. This reads model metadata; it neither generates a paid image nor saves the form.
4. Save settings. The key is encrypted in the database using the existing server encryption key. Its value is never returned to the browser or included in audit records.

OpenAI retains the existing server key until changed. Google Gemini needs a separate key for a billing-enabled Google Cloud project and confirmation of its data terms. Keep OpenAI selected until the alternative has been checked with representative product scenes. No provider automatically falls back to another provider.

Removing a key requires explicit confirmation and disables that provider’s environment-key fallback. New previews pause when the active provider is not configured. Add a key to restore service. Existing successfully generated previews keep their normal expiry.

## Shopper photos and usage

Consent names the Shopify store. A separate notice identifies the actual AI processor and links to the privacy notice. A provider configuration change requires the shopper to refresh and consent again before submitting a photo; queued requests are checked before dispatch. Already running requests finish with the configuration they started with.

API fees are separate from Shopify charges. One successful image still counts once; merchant allowances, budgets and custom grants are unchanged. The connection check does not prove generation quota or real-world speed. The app’s 15-minute access expiry is separate from provider retention.

## Deployment

Apply the additive AIProviderSettings/AIProviderCredential migration before starting the new app and worker. Back up PostgreSQL first. Preserve SESSION_ENCRYPTION_KEY permanently; changing it without a migration makes encrypted credentials unreadable. Missing image-provider keys no longer prevent the admin server from starting, so an admin can repair settings through this page. Image submissions fail closed until configured. The Shopify theme extension must also be released for the consent, animation and clickable branding updates.
