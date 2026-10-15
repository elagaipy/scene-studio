import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { requireMerchant } from "../services/access.server";
import { getMerchantDashboard } from "../services/core.server";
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
  return { ...(await getMerchantDashboard(shop.id)), demo };
}

export default function Overview() {
  const { shop, period, plan, usage, jobs, stats, demo, access } =
    useLoaderData<typeof loader>();
  return (
    <s-page heading="Overview" inlineSize="large">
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
            <s-badge>{plan.name} plan</s-badge>
            <s-badge tone={shop.widgetEnabled ? "success" : "neutral"}>
              Widget {shop.widgetEnabled ? "enabled" : "off"}
            </s-badge>
          </s-stack>
        </s-stack>
      </s-section>
      <s-section>
        <Metrics>
          <Metric
            title="Images generated"
            value={count(usage.generated)}
            detail={
              access.assignment
                ? "Successful images in this allowance period"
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
      <s-section slot="aside" heading="Storefront setup">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Let shoppers style their table with products from your store,
            preview a scene, and add their selection to the cart.
          </s-paragraph>
          <s-unordered-list>
            <s-list-item>Choose your image limit and budget.</s-list-item>
            <s-list-item>Enable generation in widget settings.</s-list-item>
            <s-list-item>
              Add the Scene Studio app block in your theme editor.
            </s-list-item>
          </s-unordered-list>
          <s-button href="/app/settings">Finish setup</s-button>
        </s-stack>
      </s-section>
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
