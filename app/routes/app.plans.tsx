import {
  data,
  Form,
  useActionData,
  useLoaderData,
  useRevalidator,
} from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireMerchant } from "../services/access.server";
import { assertSameOrigin } from "../services/security.server";
import { getMerchantDashboard } from "../services/core.server";
import { getActiveCustomPlanAssignment } from "../services/custom-plans.server";
import { setDemoPlan } from "../services/billing.server";
import {
  loadPlansBilling,
  planStatusPresentation,
} from "../services/plans-page.server";
import { useCallback, useEffect, useRef } from "react";
import { PLAN_LIST, getPlan } from "../domain/plans";
import {
  SubscriptionCheckButton,
  SubscriptionTiming,
} from "../components/subscription-status";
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
  const assignment = await getActiveCustomPlanAssignment(shop.id);
  const billing = await loadPlansBilling(
    shop,
    demo,
    undefined,
    Boolean(assignment),
  );
  const dashboard = await getMerchantDashboard(shop.id);
  return {
    ...dashboard,
    demo,
    ...billing,
    planStatus: planStatusPresentation(
      billing.subscriptionState,
      billing.subscription
        ? getPlan(billing.subscription.selectedPlanKey)
        : dashboard.plan,
      Boolean(billing.billingUrl) || demo,
    ),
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
    planStatus,
    subscription,
    access,
    shop,
  } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const revalidator = useRevalidator();
  const lastFocusCheck = useRef(0);
  const checkInFlight = useRef(false);
  const checkSubscription = useCallback(() => {
    if (checkInFlight.current || revalidator.state !== "idle") return;
    checkInFlight.current = true;
    lastFocusCheck.current = Date.now();
    void revalidator.revalidate().finally(() => {
      checkInFlight.current = false;
    });
  }, [revalidator]);
  useEffect(() => {
    if (demo) return;
    const checkOnReturn = () => {
      if (
        document.visibilityState !== "visible" ||
        revalidator.state !== "idle" ||
        Date.now() - lastFocusCheck.current < 5000
      )
        return;
      checkSubscription();
    };
    window.addEventListener("focus", checkOnReturn);
    document.addEventListener("visibilitychange", checkOnReturn);
    return () => {
      window.removeEventListener("focus", checkOnReturn);
      document.removeEventListener("visibilitychange", checkOnReturn);
    };
  }, [demo, revalidator, checkSubscription]);
  return (
    <s-page heading="Plans" inlineSize="large">
      <DemoBanner demo={demo} />
      <Notice error={result?.error} success={result?.success} />
      {billingMessage ? (
        <s-banner
          heading={
            billingUrl
              ? "Subscription check needs attention"
              : access.assignment
                ? "Shopify paid plans are not available yet"
                : "Plan setup is incomplete"
          }
          tone={access.assignment ? "info" : "warning"}
        >
          <s-stack direction="block" gap="base">
            <s-paragraph>{billingMessage}</s-paragraph>
            <s-stack direction="inline" gap="base">
              <SubscriptionCheckButton
                checking={revalidator.state !== "idle"}
                onCheck={checkSubscription}
              />
              <s-link href="/app/support">Contact support</s-link>
            </s-stack>
          </s-stack>
        </s-banner>
      ) : null}
      <s-section heading="Your Shopify subscription">
        <s-stack direction="block" gap="base">
          <s-stack direction="inline" gap="base">
            <s-heading>
              {subscription
                ? getPlan(subscription.selectedPlanKey).name
                : planStatus.heading}
            </s-heading>
            <s-badge tone={planStatus.currentPlanKey ? "success" : "warning"}>
              {planStatus.badge}
            </s-badge>
          </s-stack>
          {planStatus.currentPlanKey &&
          !access.assignment &&
          !subscription?.trialEndsAt ? (
            <s-paragraph>
              {count(current.includedImages)} included images ·{" "}
              {access.assignment ? "Allowance period" : "Billing period"}{" "}
              {date(period.start)} – {date(period.end)}
            </s-paragraph>
          ) : planStatus.detail ? (
            <s-paragraph>{planStatus.detail}</s-paragraph>
          ) : null}
          {subscription ? (
            <SubscriptionTiming
              subscription={subscription}
              trialImages={getPlan("trial").includedImages}
              complimentary={Boolean(access.assignment)}
            />
          ) : null}
          <s-paragraph color="subdued">
            Every successful image counts once. Unused images do not carry over.
            Merchant tests and shopper generations share the same allowance.
          </s-paragraph>
          {!access.assignment && shop.billingModel === "fixed_extra_cost_v1" ? (
            <s-paragraph>
              Plan changes apply to new requests after Shopify confirms the
              change. Images already used in the same billing period still count
              toward the new allowance; earlier charges are not repriced.
              Requests in progress keep their original maximum charge. A new
              billing period starts a fresh allowance. Shopify may schedule a
              downgrade for the next period.
            </s-paragraph>
          ) : null}

          {!demo && billingUrl ? (
            <s-button variant="primary" href={billingUrl} target="_top">
              {planStatus.currentPlanKey
                ? "Manage plan in Shopify"
                : "Review plans in Shopify"}
            </s-button>
          ) : null}
          {!demo && !billingMessage ? (
            <SubscriptionCheckButton
              checking={revalidator.state !== "idle"}
              onCheck={checkSubscription}
            />
          ) : null}
        </s-stack>
      </s-section>
      {access.assignment ? (
        <s-section heading="Your free custom allowance">
          <s-stack direction="block" gap="base">
            <s-heading>{current.name}</s-heading>
            <s-badge tone="success">Free custom allowance</s-badge>
            <s-paragraph>
              {count(current.includedImages)} included images ·{" "}
              {date(period.start)} – {date(period.end)}
            </s-paragraph>
            <s-paragraph>
              This allowance currently supplies your images. It does not replace
              or cancel the Shopify subscription shown above. After expiry,
              access returns to your verified Shopify plan.
            </s-paragraph>
            <s-paragraph>
              There are no extra usage charges or automatic renewal for this
              allowance. Your image limit is {count(shop.imageLimit)}. Powered
              by Scene Studio branding stays visible.
            </s-paragraph>
          </s-stack>
        </s-section>
      ) : null}
      <s-section heading="Compare plans">
        <s-stack direction="block" gap="base">
          <s-paragraph color="subdued">
            {billingUrl
              ? "Pricing in USD. Review the final price and approve any subscription change in Shopify."
              : "Proposed pricing in USD. Final prices and any subscription change are shown for your approval in Shopify."}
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
                  {(subscription?.selectedPlanKey ??
                    planStatus.currentPlanKey) === plan.key ? (
                    <s-badge tone="success">Current</s-badge>
                  ) : (
                    <s-badge>
                      {billingUrl
                        ? plan.key === "trial"
                          ? "Free trial"
                          : "Monthly plan"
                        : "Draft price"}
                    </s-badge>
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
                      {(subscription?.selectedPlanKey ??
                        planStatus.currentPlanKey) === plan.key ? (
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
                      {...((subscription?.selectedPlanKey ??
                        planStatus.currentPlanKey) === plan.key
                        ? { disabled: true }
                        : {})}
                    >
                      {(subscription?.selectedPlanKey ??
                        planStatus.currentPlanKey) === plan.key
                        ? "Current plan"
                        : "Review in Shopify"}
                    </s-button>
                  ) : (
                    <s-button disabled>Setup pending</s-button>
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
