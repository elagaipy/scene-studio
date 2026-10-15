# Theme block customization and compatibility

Scene Studio is a theme app block for Shopify Online Store 2.0 themes. A supported placement needs a JSON template and a section that renders `@app` blocks. If a product section does not accept app blocks, use an Apps section on a supported page template. Legacy themes without app-block support, checkout pages and headless storefronts need a separate integration and are not covered by this block. See [Shopify's app-block support requirements](https://shopify.dev/docs/apps/build/online-store/theme-app-extensions/configuration#app-block-support-in-themes).

## Merchant setup

1. Install Scene Studio, select a plan and check the image limits in **Image usage**.
2. Open **Controls** in the app, then open the Shopify theme editor. Start with a duplicate or draft theme.
3. Choose the page template and add **Scene styling workspace** under Scene Studio to a compatible section or a new Apps section.
4. Select the block to edit its appearance. Choose the theme-derived appearance for a close starting match, or set custom colors and spacing. Keep text, buttons and focus indicators readable against the selected background.
5. Save the draft and preview it on desktop and mobile. Check product selection, quantity changes, upload consent, error messages, the preview and cart behavior.
6. Enable shopper generation in the app's Controls only when subscription verification, the image provider and the background worker are ready. Saving the block alone does not enable paid image generation.
7. Publish the theme after the store-specific checks below pass.

Appearance belongs to each saved block instance in the Shopify theme editor. Usage, budgets, service enablement and subscription status belong to the merchant account in Scene Studio. A visual preview does not prove that billing or live image generation is connected.

## Appearance controls

| Control | What it changes |
| --- | --- |
| Heading, Description, Preview button label | Customer-facing introduction and generation button text. |
| Layout | Catalog and selection side by side, or catalog above selection. Narrow blocks stack automatically. |
| Colors | Inherit theme, or use the custom palette below. |
| Background, Text, Cards and fields | Main surfaces and text colors. |
| Buttons and accents, Button text, Borders | Interactive surfaces, contrast and separators. |
| Corner radius | 0–32px rounding. |
| Block padding | 0–48px internal spacing. |
| Column spacing | 12–40px gap. |
| Maximum width | 600–1600px cap, while remaining responsive to a narrower parent section. |
| Hide Powered by Scene Studio | Effective only when the server confirms an active paid entitlement. |

Keep **App proxy path** at `/apps/scene-studio` unless the store's actual Shopify app proxy path has been changed. It is a connection setting, not a style option. Local appearance controls preview the design on this computer; they do not save a merchant's Shopify theme.

## Attribution

- The zero-price Free/trial tier requires a linked **24×24 Scene Studio icon**, with “Powered by Scene Studio” as its accessible label and tooltip. This follows Shopify's [standard app attribution guidance](https://shopify.dev/docs/apps/launch/shopify-app-store/best-practices#app-name-branding). Paid entitlement allows the merchant to hide it using the block's branding setting. The Liquid fallback, runtime and local preview use the same mark; the theme extension serves its icon from Shopify's CDN.
- Plan eligibility is checked by the app server; a theme setting cannot grant paid entitlement. Unknown or unverified subscription state keeps the attribution visible.
- After the App Store listing is published, set `SHOPIFY_APP_STORE_URL` on the app server to the actual HTTPS listing URL on `apps.shopify.com`, then restart the web process. This setting is app-wide, not merchant-editable.
- Before that URL exists, leave it empty. Attribution remains plain text, avoiding a link to an unpublished listing or another app.
- This is an application feature rule. A store owner can edit their own theme or add CSS; it is not tamper-proof digital rights management.

## Theme behavior to verify

The block should inherit the surrounding theme's font and support theme colors while keeping its CSS and events scoped to its own container. Each block instance must retain independent selections and DOM identifiers. Adding, removing or changing the block in the editor must initialize and clean up its listeners, polling and requests correctly. Storefront cart requests must preserve Shopify's locale root and use Shopify's cart flow.

These design measures reduce collisions with themes; they do not establish compatibility with every customized theme or third-party cart drawer. Use the cart page as the integration baseline and check any store-specific cart drawer separately.

## Acceptance checklist

Record the theme name and version, template/section, browser, viewport, date and app commit for each run.

| Area | Acceptance check |
| --- | --- |
| Theme editor | Add, select, move, duplicate and remove the block; change appearance repeatedly; save and reopen. No duplicate requests or stale controls. |
| Multiple blocks | Render two instances with different appearance settings. Product selection, uploads, labels and status updates stay independent. |
| Layout | Check a wide section, a narrow product column, 320/375px mobile, tablet and desktop. No clipped controls or horizontal page scrolling. |
| Appearance | Theme-derived and custom colors; dark/light backgrounds; font inheritance; spacing, corner and width extremes. |
| Accessibility | Complete the flow using a keyboard, visible focus, meaningful labels and screen-reader status announcements; verify contrast and 200% zoom. |
| Catalog | Search; empty results; unavailable variants; quantity limits; different market/currency; selling-plan-only products; network errors. |
| Cart | Add the exact selected variants/quantities, preserve locale, handle stock changes and verify the cart page. Confirm any theme-specific drawer behavior separately. |
| Images | Test one authorized real generation, failed/uncertain outcomes, expired output and the 15-minute cleanup process. Confirm one delivered image counts once. |
| Branding | Free/trial cannot hide attribution; verified paid can; unknown subscription keeps it; only the configured published listing becomes a link. |
| Performance | Compare storefront Lighthouse before/after enabling the block. Check network requests with the block absent, editor reloads and slow mobile conditions. |

## Evidence and remaining coverage

The earlier development build was exercised in a Shopify draft theme, including catalog loading through the signed app proxy and exact variant/quantity cart addition. That evidence predates the appearance/branding update and must not be treated as certification of the updated block.

| Theme or environment | Evidence status |
| --- | --- |
| Earlier development draft theme (Horizon) | Catalog and cart flow previously checked; updated customization requires a new run. |
| Updated block in Horizon | Pending store/theme-editor acceptance run. |
| Updated block in Dawn | Pending store/theme-editor acceptance run. |
| Merchant's chosen theme and custom cart integrations | Pending per-store acceptance run. |
| Updated local demo (2026-10-14) | Desktop split/stacked layout, live heading/button text/custom palette, catalog selection, navigation/remount and 320px CSS-width mobile layout checked. No horizontal overflow observed. Unverified paid entitlement retained branding when hide was selected. |

The updated extension passed Shopify AI Toolkit full-theme validation for all five files with no findings. Nine widget behavioral tests cover Free/paid branding, unsafe listing URLs, session failure, repeated assets/editor lifecycle, concurrent catalog loading, stale-search cancellation, independent block instances, locale cart paths and asset budgets. Eleven backend tests cover branding eligibility, listing URLs and subscription refresh behavior.

The initial JavaScript loader is 3,498 bytes (1,133 bytes gzip), compared with the previous 18,049-byte initial script. The larger runtime is deferred until the block approaches the viewport, receives interaction, or is opened in the theme editor. This is an initial asset reduction, not a measured Lighthouse improvement.

Local tests are not a substitute for a Shopify theme-editor run or live provider/billing verification.

Do not advertise “all themes supported” or measured performance improvements until corresponding evidence exists. Shopify's [theme app extension guidance](https://shopify.dev/docs/apps/build/online-store/theme-app-extensions/configuration) describes supported placement, asset loading and editor integration; this checklist verifies Scene Studio's implementation in the actual theme.
