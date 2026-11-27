import { getPlan } from "../domain/plans";
import type { VerifiedSubscriptionDetails } from "../services/billing.server";

const displayDate = (value: string) =>
  new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value)) + " UTC";

export function SubscriptionCheckButton({
  checking,
  onCheck,
}: {
  checking: boolean;
  onCheck: () => void;
}) {
  return (
    <s-button
      {...(checking ? { disabled: true, loading: true } : {})}
      onClick={onCheck}
    >
      {checking ? "Checking subscription…" : "Verify subscription with Shopify"}
    </s-button>
  );
}

export function SubscriptionTiming({
  subscription,
  trialImages,
  complimentary,
}: {
  subscription: VerifiedSubscriptionDetails;
  trialImages: number;
  complimentary: boolean;
}) {
  const selected = getPlan(subscription.selectedPlanKey);
  return (
    <s-stack direction="block" gap="base">
      {subscription.trialEndsAt ? (
        <>
          <s-badge tone="info">
            {selected.key === "trial" ? "Free trial" : `${selected.name} trial`}
          </s-badge>
          <s-paragraph>
            {selected.key === "trial" ? (
              <>
                Your free Trial is active until{" "}
                {displayDate(subscription.trialEndsAt)}.
              </>
            ) : (
              <>
                You selected {selected.name} in Shopify. Its trial ends{" "}
                {displayDate(subscription.trialEndsAt)}. Monthly billing has not
                started.
              </>
            )}
          </s-paragraph>
          {!complimentary ? (
            <s-paragraph>
              Your trial includes {trialImages} images with no extra usage
              charges.{" "}
              {selected.key !== "trial" ? (
                <>
                  The {selected.name} monthly allowance starts after Shopify
                  confirms its first billing cycle.
                </>
              ) : null}
            </s-paragraph>
          ) : null}
        </>
      ) : null}
      {subscription.scheduledPlanKey ? (
        <s-banner heading="Plan change scheduled" tone="info">
          <s-paragraph>
            {getPlan(subscription.scheduledPlanKey).name} is scheduled to start{" "}
            {subscription.scheduledEffectiveAt
              ? displayDate(subscription.scheduledEffectiveAt)
              : "at the next Shopify billing cycle"}
            . {selected.name} remains your current subscription until then.
          </s-paragraph>
        </s-banner>
      ) : null}
      {subscription.cancelAtEndOfCycle ? (
        <s-paragraph>
          This subscription is set to end{" "}
          {subscription.currentBillingCycle
            ? displayDate(subscription.currentBillingCycle.endTime)
            : "at the end of its current cycle"}
          . Review your plan in Shopify to manage it.
        </s-paragraph>
      ) : null}
    </s-stack>
  );
}
