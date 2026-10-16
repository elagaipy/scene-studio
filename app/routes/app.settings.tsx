import { useRef, useState } from "react";
import {
  data,
  Form,
  useActionData,
  useLoaderData,
  useNavigation,
} from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireMerchant } from "../services/access.server";
import { assertSameOrigin } from "../services/security.server";
import { AppError, updateControls } from "../services/core.server";
import {
  count,
  dashboardLinks,
  DemoBanner,
  fieldChecked,
  money,
  Notice,
  SubmitButton,
} from "../components/dashboard-ui";

import { MerchantSaveBar } from "../components/merchant-save-bar";

export const links = dashboardLinks;
export async function loader({ request }: LoaderFunctionArgs) {
  const { shop, demo } = await requireMerchant(request);
  return { shop, demo };
}
export async function action({ request }: ActionFunctionArgs) {
  assertSameOrigin(request);
  const { shop } = await requireMerchant(request);
  const form = await request.formData();
  try {
    await updateControls(shop.id, {
      imageLimit: shop.imageLimit,
      budgetCents: shop.budgetCents,
      overageEnabled: shop.overageEnabled,
      widgetEnabled: form.get("widgetEnabled") === "true",
    });
    return {
      success: "Your storefront generation setting is saved.",
      savedControls: { widgetEnabled: form.get("widgetEnabled") === "true" },
      error: undefined,
    };
  } catch (error) {
    return data(
      {
        error:
          error instanceof AppError
            ? error.message
            : "We could not save your settings. Try again.",
        success: undefined,
      },
      { status: error instanceof AppError ? error.status : 500 },
    );
  }
}
export default function Settings() {
  const { shop, demo } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const [enabled, setEnabled] = useState(shop.widgetEnabled);
  const formRef = useRef<HTMLFormElement>(null);
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const dirty = enabled !== shop.widgetEnabled;
  const [settledResult, setSettledResult] = useState(result);
  if (result !== settledResult) {
    // Adjust before rendering a new action result, not on loader revalidation.
    // Failed actions keep the edited value and save bar intact.
    setSettledResult(result);
    if (result?.success) setEnabled(result.savedControls.widgetEnabled);
  }
  return (
    <s-page heading="Widget settings">
      <MerchantSaveBar
        id="storefront-settings-save-bar"
        enabled={!demo}
        dirty={dirty}
        formRef={formRef}
        onDiscard={() => setEnabled(shop.widgetEnabled)}
      />
      <DemoBanner demo={demo} />
      <Notice error={result?.error} success={result?.success} />
      <s-section heading="Storefront generations">
        <Form method="post" className="ss-form" ref={formRef}>
          <input type="hidden" name="widgetEnabled" value={String(enabled)} />
          <s-checkbox
            id="widget-enabled"
            {...(busy ? { disabled: true } : {})}
            label="Enable image generation for shoppers"
            details="Allow your installed Scene Studio theme block to request previews. Your image and budget limits always apply."
            {...(enabled ? { checked: true } : {})}
            onInput={(event) => setEnabled(fieldChecked(event))}
          />
          <s-paragraph color="subdued">
            Saving this setting enables the service. The widget appears after
            you add its app block in your theme editor.
          </s-paragraph>
          <s-stack direction="inline" gap="base">
            {demo ? <SubmitButton>Save settings</SubmitButton> : null}
            <s-button href="/app/usage" variant="tertiary">
              Review usage limits
            </s-button>
          </s-stack>
        </Form>
      </s-section>
      <s-section heading="Add the shopper experience">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Scene Studio requires an Online Store 2.0 theme with JSON templates
            and app block support. You can use a home, product, collection, or
            page template when its sections accept app blocks. Vintage themes,
            checkout pages, and headless storefronts are not supported.
          </s-paragraph>
          <s-ordered-list>
            <s-list-item>
              Choose a theme below to open Online Store &gt; Themes. Find the
              theme you want to use and select Edit theme. Start with a
              duplicate or draft theme if you want to try the setup before going
              live.
            </s-list-item>
            <s-list-item>
              In the theme editor, choose the page template where shoppers will
              create previews. In a compatible section, select Add block &gt;
              Apps &gt; Scene styling workspace. If the section does not accept
              app blocks, use Add section &gt; Apps and select Scene styling
              workspace instead.
            </s-list-item>
            <s-list-item>
              Select the block to adjust its heading, colors, layout, and
              spacing. Preview your changes on desktop and mobile, then save the
              theme. Saving a draft theme does not publish it to your
              storefront.
            </s-list-item>
            <s-list-item>
              Return here, enable image generation for shoppers, and save your
              settings. Check that your plan or custom allowance is active and
              your image limits allow another preview.
            </s-list-item>
            <s-list-item>
              Open the theme preview and test product selection, variants,
              quantities, a generated preview, and add to cart. Review the
              consent and AI provider notice before generating. Upload only
              photos you have permission to use. Publish the theme only when you
              are happy with the result.
            </s-list-item>
          </s-ordered-list>
          {demo ? (
            <s-button href="/stylist">Open local shopper preview</s-button>
          ) : (
            <s-stack direction="inline" gap="base">
              <s-button
                href={`https://${shop.domain}/admin/themes`}
                target="_blank"
              >
                Choose a theme
              </s-button>
              <s-button
                href={`https://${shop.domain}/admin/themes/current/editor`}
                target="_blank"
                variant="tertiary"
              >
                Open current theme
              </s-button>
            </s-stack>
          )}
          <s-paragraph>
            To move the block, drag its handle in the theme editor sidebar to
            another supported position. To remove it, select Scene styling
            workspace and choose Remove block. Save after either change.
            Removing the block does not cancel your plan; manage your plan in
            the app. If you switch themes, add the block to the new theme too.
          </s-paragraph>
          <s-paragraph color="subdued">
            If Scene styling workspace is missing from the Apps picker, check
            that Scene Studio is installed and try an Apps section on a
            supported template. If your theme has no app block support, choose a
            compatible theme or contact support. No theme code edits are needed.
          </s-paragraph>
          <s-link
            href="https://help.shopify.com/en/manual/online-store/themes/customizing-themes/apps"
            target="_blank"
          >
            Shopify guide to adding app blocks
          </s-link>
          <s-link href="/app/support">Get theme setup help</s-link>
        </s-stack>
      </s-section>
      <s-section heading="Block appearance">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Customize each block in your Shopify theme editor. Start with theme
            styling to inherit your store’s fonts and colors, or choose custom
            colors for the background, cards, text, buttons, and borders.
          </s-paragraph>
          <s-paragraph>
            Adjust the heading, description, preview button label, width,
            spacing, rounded corners, and stacked or side-by-side layout.
            Changes apply to that block and can be previewed before you save.
          </s-paragraph>
          <s-paragraph>
            “Powered by Scene Studio” is required on the free trial. Active paid
            plans can hide it using the block’s branding setting. Free custom
            allowances always retain the branding. Once published, the credit
            links to our Shopify App Store listing.
          </s-paragraph>
          <s-paragraph color="subdued">
            Use an Online Store 2.0 theme with app block support. Check the
            block on desktop and mobile before publishing your theme.
          </s-paragraph>
          {demo ? (
            <s-button href="/stylist">Try appearance controls</s-button>
          ) : (
            <s-button
              href={`https://${shop.domain}/admin/themes/current/editor`}
              target="_blank"
            >
              Customize in theme editor
            </s-button>
          )}
        </s-stack>
      </s-section>
      <s-section heading="Customer photos and preview retention">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Shoppers may use their own table photo after confirming that they
            have permission to upload it and allow processing by the AI provider
            identified in the widget.
          </s-paragraph>
          <s-paragraph>
            Preview access expires 15 minutes after the request. Uploaded photos
            are removed after processing, and background cleanup removes expired
            files and prompts. Service outages can delay physical deletion. The
            selected AI provider has separate retention rules. Usage totals
            remain available without the photo. AI previews may differ from real
            product proportions or colors; shoppers should check product details
            before purchasing.
          </s-paragraph>
          <s-paragraph>
            Review your store’s retained shopper submissions, selected products,
            consent and temporary images in request history. Request content
            becomes inaccessible at expiry; this view does not extend retention.
          </s-paragraph>
          <s-link href="/app/requests">Review preview requests</s-link>
          <s-link href="/app/support">
            Ask about privacy and data handling
          </s-link>
          <s-link href="/privacy" target="_blank">
            Read the privacy notice
          </s-link>
          <s-link href="/terms" target="_blank">
            Read the terms of use
          </s-link>
        </s-stack>
      </s-section>
      <s-section slot="aside" heading="Current controls">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            {count(shop.imageLimit)} images maximum per period.
          </s-paragraph>
          <s-paragraph>
            {money(shop.budgetCents)} extra usage budget.
          </s-paragraph>
          <s-paragraph>
            Extra usage is {shop.overageEnabled ? "enabled" : "off"}.
          </s-paragraph>
          <s-link href="/app/usage">Change controls</s-link>
          <s-link href="/app/support">Get setup help</s-link>
        </s-stack>
      </s-section>
    </s-page>
  );
}
