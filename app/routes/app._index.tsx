import type { LoaderFunctionArgs } from "react-router";
import { redirect, useLoaderData } from "react-router";
import { authenticatedBillingReturnPath } from "../services/billing-return";
import { loadPlansBilling } from "../services/plans-page.server";
import { getActiveCustomPlanAssignment } from "../services/custom-plans.server";
import { getPlan } from "../domain/plans";
import { SubscriptionTiming } from "../components/subscription-status";
import { requireMerchant } from "../services/access.server";
import { getMerchantDashboard } from "../services/core.server";
import { StorefrontSetup } from "../components/storefront-setup";
import {
  count,
  dashboardLinks,
  date,
  dateTime,
  DemoBanner,
  EmptyState,
  label,
  Metric,
  Metrics,
  money,
  PeriodUsage,
  StatusBadge,
  SubscriptionBanner,
} from "../components/dashboard-ui";

export const links = dashboardLinks;
export async function loader({ request }: LoaderFunctionArgs) {
  const { shop, demo } = await requireMerchant(request);
  // Authentication precedes return routing. The URL only prompts a fresh
  // Partner API read on Plans; it can never select or activate a plan.
  const billingReturn = authenticatedBillingReturnPath(request, demo);
  if (billingReturn) return redirect(billingReturn);
  const assignment = await getActiveCustomPlanAssignment(shop.id);
  const billing = await loadPlansBilling(
    shop,
    demo,
    undefined,
    Boolean(assignment),
  );
  return { ...(await getMerchantDashboard(shop.id)), demo, ...billing };
}

export default function Overview() {
  const {
    shop,
    period,
    plan,
    usage,
    jobs,
    stats,
    demo,
    access,
    subscription,
    subscriptionState,
  } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Overview" inlineSize="base">
      <s-button slot="primary-action" variant="primary" href="/app/studio">
        Try a scene preview
      </s-button>
      <s-button slot="secondary-actions" href="/app/settings">
        Widget settings
      </s-button>
      <DemoBanner demo={demo} />
      <SubscriptionBanner
        demo={demo}
        status={shop.subscriptionStatus}
        complimentary={access.assignment}
      />
      <s-section>
        <s-stack direction="block" gap="base">
          <s-heading>{shop.name || shop.domain}</s-heading>
          <s-paragraph color="subdued">
            Your image generation, spend, and storefront controls in one place.
          </s-paragraph>
          <s-stack direction="inline" gap="base">
            <StatusBadge status={shop.status} />
            <s-badge>
              {demo
                ? `${plan.name} plan`
                : subscription
                  ? `${getPlan(subscription.selectedPlanKey).name} subscription`
                  : subscriptionState === "cancelled"
                    ? "No active Shopify subscription"
                    : "Subscription not verified"}
            </s-badge>
            {access.assignment ? (
              <s-badge>{plan.name} allowance</s-badge>
            ) : null}
            <s-badge tone={shop.widgetEnabled ? "success" : "neutral"}>
              Shopper generation {shop.widgetEnabled ? "on" : "off"}
            </s-badge>
          </s-stack>
        </s-stack>
      </s-section>
      {subscription ? (
        <s-section heading="Shopify plan status">
          <SubscriptionTiming
            subscription={subscription}
            trialImages={getPlan("trial").includedImages}
            complimentary={Boolean(access.assignment)}
          />
          <s-link href="/app/plans">Review subscription</s-link>
        </s-section>
      ) : null}
      <s-section>
        <Metrics>
          <Metric
            title="Images generated"
            value={count(usage.generated)}
            detail={
              access.assignment
                ? "Successful images in this allowance period"
                : subscription?.trialEndsAt
                  ? "Successful images in this trial"
                  : "Successful images this billing period"
            }
          />
          <Metric
            title="Included remaining"
            value={count(
              Math.max(0, usage.included - usage.generated - usage.reserved),
            )}
            detail={`${count(usage.included)} included with ${plan.name}`}
          />
          <Metric
            title="Estimated extra usage"
            value={money(usage.estimatedCents)}
            detail="Successful images beyond the allowance"
          />
          <Metric
            title="Open support tickets"
            value={count(stats.openTickets)}
            detail="Conversations awaiting resolution"
          />
        </Metrics>
      </s-section>
      <s-section
        heading={
          access.assignment
            ? "Current allowance period"
            : subscription?.trialEndsAt
              ? "Current trial period"
              : "Current billing period"
        }
      >
        <s-stack direction="block" gap="base">
          <s-paragraph color="subdued">
            {date(period.start)} – {date(period.end)} · USD
          </s-paragraph>
          <PeriodUsage
            used={usage.generated}
            reserved={usage.reserved}
            included={usage.included}
          />
          <s-stack direction="inline" gap="base">
            <s-button href="/app/usage">Usage and limits</s-button>
            <s-button href="/app/plans" variant="tertiary">
              Compare plans
            </s-button>
          </s-stack>
        </s-stack>
      </s-section>
      <s-section heading="Recent generations" padding="none">
        {jobs.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Generation</s-table-header>
              <s-table-header listSlot="labeled">Style</s-table-header>
              <s-table-header listSlot="labeled">Status</s-table-header>
              <s-table-header listSlot="labeled">Created</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {jobs.slice(0, 8).map((job) => (
                <s-table-row key={job.id}>
                  <s-table-cell>
                    <s-link href="/app/studio">
                      {job.prompt.length > 72
                        ? `${job.prompt.slice(0, 72)}…`
                        : job.prompt}
                    </s-link>
                  </s-table-cell>
                  <s-table-cell>{label(job.style)}</s-table-cell>
                  <s-table-cell>
                    <StatusBadge status={job.status} />
                  </s-table-cell>
                  <s-table-cell>{dateTime(job.createdAt)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <EmptyState
            title="Your first scene starts here"
            detail="Create a merchant preview to test your styles. Your shopper widget generates scenes using products from your catalog."
            href="/app/studio"
            action="Try a scene preview"
          />
        )}
      </s-section>
      <StorefrontSetup
        key={shop.id}
        shopId={shop.id}
        demo={demo}
        widgetEnabled={shop.widgetEnabled}
        accountReady={
          shop.status === "active" &&
          (Boolean(access.assignment) ||
            ["active", "trial"].includes(shop.subscriptionStatus))
        }
      />
      <s-section slot="aside" heading="Spend controls">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            <s-text type="strong">{count(shop.imageLimit)}</s-text> images
            maximum per period.
          </s-paragraph>
          <s-paragraph>
            Extra usage is {shop.overageEnabled ? "enabled" : "off"}.{" "}
            {shop.overageEnabled
              ? `Your extra usage budget is ${money(shop.budgetCents)}.`
              : "Generation stops when your included allowance is used."}
          </s-paragraph>
          <s-link href="/app/usage">Manage limits</s-link>
        </s-stack>
      </s-section>
    </s-page>
  );
}
