import { data, Form, useActionData, useLoaderData } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireMerchant } from "../services/access.server";
import { assertSameOrigin } from "../services/security.server";
import { getMerchantDashboard } from "../services/core.server";
import {
  pricingUrl,
  setDemoPlan,
  syncSubscription,
} from "../services/billing.server";
import { PLAN_LIST } from "../domain/plans";
import {
  count,
  dashboardLinks,
  date,
  DemoBanner,
  money,
  Notice,
  SubmitButton,
} from "../components/dashboard-ui";

export const links = dashboardLinks;
export async function loader({ request }: LoaderFunctionArgs) {
  const { shop, demo } = await requireMerchant(request);
  let billingUrl: string | null = null;
  let billingMessage: string | undefined;
  if (!demo) {
    try {
      await syncSubscription(shop.id, shop.domain);
      billingUrl = pricingUrl(shop.domain);
    } catch {
      billingMessage =
        "Plan selection is temporarily unavailable. Please contact support for help.";
    }
  }
  return {
    ...(await getMerchantDashboard(shop.id)),
    demo,
    billingUrl,
    billingMessage,
  };
}
export async function action({ request }: ActionFunctionArgs) {
  assertSameOrigin(request);
  const { shop, demo } = await requireMerchant(request);
  if (!demo)
    throw new Response("Use Shopify to approve plan changes.", { status: 403 });
  const form = await request.formData();
  const planKey = String(form.get("planKey") || "");
  if (!PLAN_LIST.some((plan) => plan.key === planKey))
    return data(
      { error: "Choose an available plan.", success: undefined },
      { status: 400 },
    );
  try {
    await setDemoPlan(shop.id, planKey);
    return {
      success: "Your local preview plan has changed. No payment was collected.",
      error: undefined,
    };
  } catch {
    return data(
      {
        error: "The preview plan could not be changed. Try again.",
        success: undefined,
      },
      { status: 500 },
    );
  }
}
export default function Plans() {
  const {
    plan: current,
    period,
    demo,
    billingUrl,
    billingMessage,
  } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  return (
    <s-page heading="Plans" inlineSize="large">
      <DemoBanner demo={demo} />
      <Notice
        error={result?.error || billingMessage}
        success={result?.success}
      />
      <s-section heading="Your current plan">
        <s-stack direction="block" gap="base">
          <s-stack direction="inline" gap="base">
            <s-heading>{current.name}</s-heading>
            <s-badge tone="success">Current plan</s-badge>
          </s-stack>
          <s-paragraph>
            {count(current.includedImages)} included images · Billing period{" "}
            {date(period.start)} – {date(period.end)}
          </s-paragraph>
          <s-paragraph color="subdued">
            Every successful image counts once. Unused images do not carry over.
            Merchant tests and shopper generations share the same allowance.
          </s-paragraph>
          {!demo && billingUrl ? (
            <s-button variant="primary" href={billingUrl} target="_top">
              Manage plan in Shopify
            </s-button>
          ) : null}
        </s-stack>
      </s-section>
      <s-section heading="Compare plans">
        <s-stack direction="block" gap="base">
          <s-paragraph color="subdued">
            Proposed pricing in USD. Final prices and any subscription change
            are shown for your approval in Shopify.
          </s-paragraph>
          <div className="ss-plans">
            {PLAN_LIST.map((plan) => (
              <s-box
                key={plan.key}
                padding="base"
                borderWidth="base"
                borderRadius="base"
                background="base"
              >
                <s-stack direction="block" gap="base">
                  <s-heading>{plan.name}</s-heading>
                  {current.key === plan.key ? (
                    <s-badge tone="success">Current</s-badge>
                  ) : (
                    <s-badge>Draft price</s-badge>
                  )}
                  <p className="ss-price">
                    {money(plan.monthlyCents)}{" "}
                    <small>{plan.key === "trial" ? "to try" : "/ month"}</small>
                  </p>
                  <s-paragraph color="subdued">{plan.description}</s-paragraph>
                  <s-divider />
                  <s-paragraph>
                    <s-text type="strong">{count(plan.includedImages)}</s-text>{" "}
                    included images
                  </s-paragraph>
                  <s-paragraph>
                    {plan.key === "trial"
                      ? "Extra usage unavailable"
                      : `${money(plan.extraImageCents)} per extra image`}
                  </s-paragraph>
                  <s-unordered-list>
                    <s-list-item>Catalog-based shopper previews</s-list-item>
                    <s-list-item>Image and budget controls</s-list-item>
                    <s-list-item>Usage dashboard and support</s-list-item>
                    <s-list-item>Theme editor appearance controls</s-list-item>
                    <s-list-item>
                      {plan.key === "trial"
                        ? "Powered by Scene Studio branding included"
                        : "Option to hide Scene Studio branding"}
                    </s-list-item>
                  </s-unordered-list>
                  {demo ? (
                    <Form method="post">
                      <input type="hidden" name="planKey" value={plan.key} />
                      {current.key === plan.key ? (
                        <s-button disabled>Current plan</s-button>
                      ) : (
                        <SubmitButton variant="secondary">
                          Preview {plan.name}
                        </SubmitButton>
                      )}
                    </Form>
                  ) : billingUrl ? (
                    <s-button
                      href={billingUrl}
                      target="_top"
                      {...(current.key === plan.key ? { disabled: true } : {})}
                    >
                      {current.key === plan.key
                        ? "Current plan"
                        : "Review in Shopify"}
                    </s-button>
                  ) : (
                    <s-button disabled>Unavailable</s-button>
                  )}
                </s-stack>
              </s-box>
            ))}
          </div>
        </s-stack>
      </s-section>
      <s-section heading="Predictable usage">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            You control the maximum images per billing period and the extra
            usage budget. Extra usage starts only after your included allowance
            and only when enabled.
          </s-paragraph>
          <s-paragraph>
            Changing or cancelling a paid plan uses Shopify billing approval
            flow. Review the confirmation page for the effective date and
            charges before accepting.
          </s-paragraph>
          <s-stack direction="inline" gap="base">
            <s-button href="/app/usage">Set usage limits</s-button>
            <s-link href="/app/support">Ask about plans</s-link>
          </s-stack>
        </s-stack>
      </s-section>
    </s-page>
  );
}
