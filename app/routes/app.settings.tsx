import { useState } from "react";
import { data, Form, useActionData, useLoaderData } from "react-router";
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
  return (
    <s-page heading="Widget settings">
      <DemoBanner demo={demo} />
      <Notice error={result?.error} success={result?.success} />
      <s-section heading="Storefront generations">
        <Form method="post" className="ss-form">
          <input type="hidden" name="widgetEnabled" value={String(enabled)} />
          <s-checkbox
            id="widget-enabled"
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
            <SubmitButton>Save settings</SubmitButton>
            <s-button href="/app/usage" variant="tertiary">
              Review usage limits
            </s-button>
          </s-stack>
        </Form>
      </s-section>
      <s-section heading="Add the shopper experience">
        <s-stack direction="block" gap="base">
          <s-ordered-list>
            <s-list-item>
              Open your theme editor and choose the page where shoppers will
              style their table.
            </s-list-item>
            <s-list-item>
              Add the Scene Studio app block. Adjust its heading and proxy path
              to suit your store.
            </s-list-item>
            <s-list-item>
              Save your theme, then test product search, the image preview, and
              add to cart.
            </s-list-item>
          </s-ordered-list>
          {demo ? (
            <s-button href="/stylist">Open local shopper preview</s-button>
          ) : (
            <s-button
              href={`https://${shop.domain}/admin/themes/current/editor`}
              target="_blank"
            >
              Open theme editor
            </s-button>
          )}
        </s-stack>
      </s-section>
      <s-section heading="Customer photos and preview retention">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Shoppers may use their own table photo after confirming that they
            have permission to upload it and allow image processing by OpenAI.
          </s-paragraph>
          <s-paragraph>
            Uploaded photos and generated scene files expire after 15 minutes.
            Usage totals remain available without the photo. AI previews may
            differ from real product proportions or colors; shoppers should
            check product details before purchasing.
          </s-paragraph>
          <s-link href="/privacy" target="_blank">
            Privacy policy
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
