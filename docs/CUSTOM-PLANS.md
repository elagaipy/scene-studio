# Free custom allowances

The owner can create complimentary plan templates at `/operator/plans` and assign them from a merchant's account page. These are fixed allowances, not recurring subscriptions.

## Use the dashboard

1. Open **Custom plans** in the admin sidebar.
2. Enter a name, description, total included images, and duration in days, then choose **Create free plan**.
3. Open **Merchants**, select a store, and find **Custom image allowance**.
4. Select a plan, record an internal reason, and activate it. Activation is immediate for an installed store.
5. View generated images, remaining allowance, and expiry on the merchant account. Revoke access from the same section when needed.

Allowed values are 1–100,000 images and 1–365 days. The merchant's own image safety limit remains in effect; assigning a larger allowance does not raise that limit. Paused stores stay paused.

## Usage and billing

- Only successful images consume the allowance. Queued or running images reserve capacity.
- Complimentary jobs are tagged with their assignment and tracked in a separate usage period. They never create a Shopify usage charge.
- Free access does not cancel or modify an existing Shopify subscription. Existing subscription fees and earlier billable usage remain separate.
- The owner pays the underlying AI provider image generation costs.
- Extra usage is disabled for the allowance. Powered by Scene Studio branding remains required.
- Access expires without automatic renewal. The store then needs a verified Shopify plan or a newly assigned free allowance to generate.

## Changing plans safely

Switching plans or revoking and reactivating within an unexpired window preserves its usage and expiry. A different template changes the image allowance only; its duration applies to the next new window. A new window begins only after the previous window expires.

Assignments cannot change while images are queued, running, uncertain, or reserved. Finish or resolve those requests first. Stale page submissions are rejected; refresh the merchant page and retry.

Templates are immutable. Archive a template to remove it from future choices; existing assignments keep their agreed terms. Create a new template to change the allowance or duration. Every create, archive, activation, and revocation is audited. Uninstall revokes grants so reinstalling cannot revive old access.

## Deployment

Apply migration `20261015010000_custom_plans` before starting the updated web and worker processes. Both SQLite and PostgreSQL migrations preserve existing Shopify usage and subscriptions. Deploy web and worker from the same image. Keep the existing operator password, session secret, and authenticator settings.
