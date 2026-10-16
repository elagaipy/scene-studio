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
import {
  AppError,
  getMerchantDashboard,
  updateControls,
} from "../services/core.server";
import {
  count,
  dashboardLinks,
  date,
  DemoBanner,
  fieldChecked,
  fieldValue,
  Metric,
  Metrics,
  money,
  Notice,
  PeriodUsage,
  SubmitButton,
  SubscriptionBanner,
} from "../components/dashboard-ui";

import { MerchantSaveBar } from "../components/merchant-save-bar";

export const links = dashboardLinks;
export async function loader({ request }: LoaderFunctionArgs) {
  const { shop, demo } = await requireMerchant(request);
  return { ...(await getMerchantDashboard(shop.id)), demo };
}
export async function action({ request }: ActionFunctionArgs) {
  assertSameOrigin(request);
  const { shop } = await requireMerchant(request);
  const form = await request.formData();
  const imageText = String(form.get("imageLimit") || "");
  const budgetText = String(form.get("budget") || "");
  const errors: { imageLimit?: string; budget?: string } = {};
  if (!/^\d+$/.test(imageText) || Number(imageText) > 1000000)
    errors.imageLimit = "Enter a whole number between 0 and 1,000,000.";
  if (!/^\d+(\.\d{1,2})?$/.test(budgetText) || Number(budgetText) > 10000)
    errors.budget =
      "Enter a USD amount between 0 and 10,000, with up to two decimals.";
  if (Object.keys(errors).length)
    return data(
      {
        error: "Review the fields below. Your limits have not changed.",
        errors,
        success: undefined,
      },
      { status: 400 },
    );
  try {
    await updateControls(shop.id, {
      imageLimit: Number(imageText),
      budgetCents: Math.round(Number(budgetText) * 100),
      overageEnabled: form.get("overageEnabled") === "true",
      widgetEnabled: shop.widgetEnabled,
    });
    return {
      success: "Your image limit and extra usage budget are saved.",
      savedControls: {
        imageLimit: Number(imageText),
        budgetCents: Math.round(Number(budgetText) * 100),
        overageEnabled: form.get("overageEnabled") === "true",
      },
      error: undefined,
      errors: {} as typeof errors,
    };
  } catch (error) {
    return data(
      {
        error:
          error instanceof AppError
            ? error.message
            : "We could not save your limits. Try again.",
        errors: {} as typeof errors,
        success: undefined,
      },
      { status: error instanceof AppError ? error.status : 500 },
    );
  }
}
export default function Usage() {
  const { shop, period, usage, plan, demo, access } =
    useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const [imageLimit, setImageLimit] = useState(String(shop.imageLimit));
  const [budget, setBudget] = useState((shop.budgetCents / 100).toFixed(2));
  const [overage, setOverage] = useState(shop.overageEnabled);
  const formRef = useRef<HTMLFormElement>(null);
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const dirty =
    imageLimit !== String(shop.imageLimit) ||
    budget !== (shop.budgetCents / 100).toFixed(2) ||
    overage !== shop.overageEnabled;
  const discard = () => {
    setImageLimit(String(shop.imageLimit));
    setBudget((shop.budgetCents / 100).toFixed(2));
    setOverage(shop.overageEnabled);
  };
  const [settledResult, setSettledResult] = useState(result);
  if (result !== settledResult) {
    // Reconcile only a new successful action, including normalized USD.
    // Loader revalidation and failed actions preserve the edited fields.
    setSettledResult(result);
    if (result?.success) {
      setImageLimit(String(result.savedControls.imageLimit));
      setBudget((result.savedControls.budgetCents / 100).toFixed(2));
      setOverage(result.savedControls.overageEnabled);
    }
  }
  return (
    <s-page heading="Usage and limits" inlineSize="large">
      <MerchantSaveBar
        id="usage-limits-save-bar"
        enabled={!demo}
        dirty={dirty}
        formRef={formRef}
        onDiscard={discard}
      />
      <s-button slot="secondary-actions" href="/app/plans">
        Compare plans
      </s-button>
      <DemoBanner demo={demo} />
      <SubscriptionBanner
        demo={demo}
        status={shop.subscriptionStatus}
        complimentary={access.assignment}
      />
      <Notice
        error={result?.error}
        success={result?.success}
        fieldErrors={{
          "image-limit": result?.errors?.imageLimit,
          "usage-budget": result?.errors?.budget,
        }}
      />
      <s-section>
        <Metrics>
          <Metric
            title="Successful images"
            value={count(usage.generated)}
            detail="Only successful results count as usage"
          />
          <Metric
            title="Reserved images"
            value={count(usage.reserved)}
            detail="Jobs currently queued or processing"
          />
          <Metric
            title="Extra images"
            value={count(usage.extraImages)}
            detail={
              access.assignment
                ? "No extra images on this allowance"
                : shop.billingModel === "fixed_extra_cost_v1"
                  ? "Successful images with a recorded extra charge"
                  : `${money(plan.extraImageCents)} per extra image`
            }
          />
          <Metric
            title="Estimated extra usage"
            value={money(usage.estimatedCents)}
            detail={
              access.assignment
                ? "Free custom allowance — no usage charges"
                : `${money(shop.budgetCents)} extra usage budget`
            }
          />
        </Metrics>
      </s-section>
      <s-section heading="Your allowance">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            {plan.name} · {date(period.start)} – {date(period.end)}
          </s-paragraph>
          <PeriodUsage
            used={usage.generated}
            reserved={usage.reserved}
            included={usage.included}
          />
        </s-stack>
      </s-section>
      <s-section heading="Generation controls">
        <Form method="post" className="ss-form" ref={formRef}>
          <input type="hidden" name="imageLimit" value={imageLimit} />
          <input type="hidden" name="budget" value={budget} />
          <input type="hidden" name="overageEnabled" value={String(overage)} />
          <s-number-field
            id="image-limit"
            {...(busy ? { disabled: true } : {})}
            label={
              access.assignment
                ? "Maximum images per allowance period"
                : "Maximum images per billing period"
            }
            value={imageLimit}
            min={0}
            max={1000000}
            step={1}
            details="A hard limit across your shopper widget and merchant previews. Set 0 to pause new generations."
            error={result?.errors?.imageLimit}
            onInput={(event) => setImageLimit(fieldValue(event))}
            required
          />
          {access.assignment ? (
            <s-paragraph>
              Extra usage is unavailable during this free allowance. Your
              existing Shopify budget settings are preserved and apply again
              after the allowance ends.
            </s-paragraph>
          ) : null}
          <s-number-field
            {...(busy || access.assignment ? { disabled: true } : {})}
            id="usage-budget"
            label="Extra usage budget"
            value={budget}
            prefix="$"
            suffix="USD"
            min={0}
            max={10000}
            step={0.01}
            inputMode="decimal"
            details="Scene Studio stops new generation before the total completed and reserved extra-image cost would exceed this budget."
            error={result?.errors?.budget}
            onInput={(event) => setBudget(fieldValue(event))}
            required
          />
          <s-checkbox
            {...(busy || access.assignment ? { disabled: true } : {})}
            id="allow-overage"
            label="Allow extra images after the included allowance"
            {...(overage ? { checked: true } : {})}
            onInput={(event) => setOverage(fieldChecked(event))}
            details={`Extra images cost ${money(plan.extraImageCents)} each. Your plan must support usage billing and Shopify approval is required.`}
          />
          <s-stack direction="inline" gap="base">
            {demo ? <SubmitButton>Save limits</SubmitButton> : null}
            <s-button href="/app" variant="tertiary">
              Back to overview
            </s-button>
          </s-stack>
        </Form>
      </s-section>
      <s-section slot="aside" heading="How images are counted">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Each successful generated image counts as one image. Shopper
            previews and merchant tests share your allowance.
          </s-paragraph>
          <s-paragraph>
            In-progress jobs reserve one image. Failed jobs release their
            reservation. A result whose provider outcome is uncertain stays
            reserved until support resolves it, to prevent duplicate generation
            and charges.
          </s-paragraph>
          <s-paragraph>
            Extra usage includes completed images and the maximum cost reserved
            for images in progress. Shopify confirms final billed charges;
            receiving a usage event does not mean it has been billed. Monthly
            plan fees appear separately on your Shopify bill.
          </s-paragraph>
          <s-link href="/app/support">Ask about your usage</s-link>
        </s-stack>
      </s-section>
    </s-page>
  );
}
