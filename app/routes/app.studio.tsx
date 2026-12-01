import { randomUUID } from "node:crypto";
import { useEffect, useState } from "react";
import { data, useFetcher, useLoaderData, useRevalidator } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireMerchant } from "../services/access.server";
import { assertSameOrigin } from "../services/security.server";
import {
  AppError,
  getMerchantDashboard,
  reserveGeneration,
} from "../services/core.server";
import { syncSubscription } from "../services/billing.server";
import { resolveImageProviderConfig } from "../services/ai-provider-settings.server";
import { getActiveCustomPlanAssignment } from "../services/custom-plans.server";
import { PrivateImage } from "../components/private-image";
import {
  count,
  dashboardLinks,
  dateTime,
  DemoBanner,
  fieldValue,
  label,
  Notice,
  StatusBadge,
  SubscriptionBanner,
} from "../components/dashboard-ui";

export const links = dashboardLinks;
const STYLES = [
  {
    key: "quiet",
    name: "Quiet luxury",
    details: "Soft neutrals, natural light, refined details",
  },
  {
    key: "minimal",
    name: "Minimal",
    details: "Clean lines and a considered arrangement",
  },
  {
    key: "celebration",
    name: "Celebration",
    details: "A warm scene for a special gathering",
  },
  {
    key: "everyday",
    name: "Everyday",
    details: "Relaxed, practical, and inviting",
  },
];
export async function loader({ request }: LoaderFunctionArgs) {
  const { shop, demo } = await requireMerchant(request);
  return {
    ...(await getMerchantDashboard(shop.id)),
    demo,
    idempotencyKey: randomUUID(),
    now: Date.now(),
  };
}
export async function action({ request }: ActionFunctionArgs) {
  assertSameOrigin(request);
  const { shop, demo } = await requireMerchant(request);
  const form = await request.formData(),
    prompt = String(form.get("prompt") || "").trim(),
    style = String(form.get("style") || ""),
    width = String(form.get("width") || "").trim();
  const errors: { prompt?: string; width?: string } = {};
  if (prompt.length < 10 || prompt.length > 1500)
    errors.prompt = "Describe your scene in 10 to 1,500 characters.";
  if (
    width &&
    (!/^\d+(\.\d{1,2})?$/.test(width) ||
      Number(width) < 30 ||
      Number(width) > 500)
  )
    errors.width =
      "Enter a table width between 30 and 500 cm, or leave it blank.";
  if (Object.keys(errors).length)
    return data(
      {
        error: "Please review your preview details.",
        errors,
        jobId: undefined,
      },
      { status: 400 },
    );
  if (!STYLES.some((item) => item.key === style))
    return data(
      { error: "Choose a styling preset.", errors, jobId: undefined },
      { status: 400 },
    );
  try {
    const ai = demo
      ? { provider: "openai", version: 0 }
      : await resolveImageProviderConfig();
    if (!demo) {
      try {
        if (!(await getActiveCustomPlanAssignment(shop.id))) {
          await syncSubscription(shop.id, shop.domain);
        }
      } catch {
        return data(
          {
            error:
              "We could not verify your subscription. Review your plan or contact support.",
            errors,
            jobId: undefined,
          },
          { status: 503 },
        );
      }
    }
    const job = await reserveGeneration(shop.id, {
      idempotencyKey: String(form.get("idempotencyKey") || ""),
      prompt,
      style,
      inputJson: JSON.stringify({
        kind: "merchant",
        aiProvider: ai.provider,
        aiConfigVersion: ai.version,
        products: [],
        tableWidth: width ? Number(width) : undefined,
      }),
      expiresAt: new Date(Date.now() + 15 * 60000),
    });
    return { jobId: job.id, error: undefined, errors };
  } catch (error) {
    return data(
      {
        error:
          error instanceof AppError
            ? error.message
            : "We could not queue this preview. Try again.",
        errors,
        jobId: undefined,
      },
      { status: error instanceof AppError ? error.status : 500 },
    );
  }
}
export default function Studio() {
  const { jobs, usage, shop, demo, idempotencyKey, now, access } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>(),
    revalidator = useRevalidator();
  const [prompt, setPrompt] = useState(
    "An inviting table for four with ceramic plates, a small sculptural vase, and soft natural light.",
  );
  const [style, setStyle] = useState("quiet"),
    [width, setWidth] = useState("");
  const [selectedJobId, setSelectedJobId] = useState<string | undefined>();
  const [currentTime, setCurrentTime] = useState(now);
  const job =
    jobs.find((item) => item.id === (selectedJobId ?? fetcher.data?.jobId)) ??
    jobs[0];
  const pending = jobs.some(
    (item) => item.status === "queued" || item.status === "running",
  );
  const busy = fetcher.state !== "idle";
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!pending) return;
    const interval = setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        revalidator.state === "idle"
      )
        void revalidator.revalidate();
    }, 5000);
    return () => clearInterval(interval);
  }, [pending, revalidator]);
  const expired = job?.expiresAt
    ? new Date(job.expiresAt).getTime() <= currentTime
    : false;
  return (
    <s-page heading="Scene preview" inlineSize="large">
      <s-button slot="secondary-actions" href="/app/usage">
        Usage and limits
      </s-button>
      <s-button slot="secondary-actions" href="/app/requests">
        Request history
      </s-button>
      <DemoBanner demo={demo} />
      <SubscriptionBanner
        demo={demo}
        status={shop.subscriptionStatus}
        complimentary={access.assignment}
      />
      <Notice
        error={fetcher.data?.error}
        fieldErrors={{
          "scene-prompt": fetcher.data?.errors.prompt,
          "table-width": fetcher.data?.errors.width,
        }}
      />
      <s-section>
        <s-stack direction="block" gap="base">
          <s-heading>Find the right feeling for your store</s-heading>
          <s-paragraph color="subdued">
            Test a styling preset with a scene description. This merchant test
            uses one image from your shared store allowance. Your shopper widget
            uses selected catalog products and optional table photos.
          </s-paragraph>
          <s-badge>
            {count(
              Math.max(0, usage.included - usage.generated - usage.reserved),
            )}{" "}
            included images remaining
          </s-badge>
        </s-stack>
      </s-section>
      <s-section>
        <div className="ss-columns">
          <fetcher.Form
            method="post"
            className="ss-form"
            onSubmit={() => setSelectedJobId(undefined)}
          >
            <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
            <input type="hidden" name="prompt" value={prompt} />
            <input type="hidden" name="style" value={style} />
            <input type="hidden" name="width" value={width} />
            <s-select
              id="scene-style"
              label="Styling preset"
              value={style}
              onInput={(event) => setStyle(fieldValue(event))}
            >
              {STYLES.map((item) => (
                <s-option
                  value={item.key}
                  key={item.key}
                  {...(style === item.key ? { selected: true } : {})}
                >
                  {item.name}
                </s-option>
              ))}
            </s-select>
            <s-paragraph color="subdued">
              {STYLES.find((item) => item.key === style)?.details}
            </s-paragraph>
            <s-text-area
              id="scene-prompt"
              label="Describe the scene"
              value={prompt}
              onInput={(event) => setPrompt(fieldValue(event))}
              rows={5}
              maxLength={1500}
              error={fetcher.data?.errors.prompt}
              required
            />
            <s-number-field
              id="table-width"
              label="Table width (optional)"
              suffix="cm"
              min={30}
              max={500}
              step={1}
              value={width}
              details="A visual guide for the scene; the preview is not an exact measurement."
              onInput={(event) => setWidth(fieldValue(event))}
              error={fetcher.data?.errors.width}
            />
            <s-stack direction="inline" gap="base">
              <s-button
                type="submit"
                variant="primary"
                {...(busy ? { disabled: true, loading: true } : {})}
              >
                {busy ? "Queuing preview…" : "Generate one preview"}
              </s-button>
            </s-stack>
            <s-paragraph color="subdued">
              Each new request generates a new image and counts toward usage
              when successful. Previews are available for 15 minutes.
            </s-paragraph>
          </fetcher.Form>
          <div>
            <div className="ss-preview">
              {job?.status === "succeeded" && !expired ? (
                <PrivateImage
                  key={`output:${job.id}`}
                  id={job.id}
                  kind="output"
                  alt={`${label(job.style)} table styling preview. AI-generated illustration.`}
                />
              ) : (
                <div className="ss-preview-copy">
                  <s-stack direction="block" gap="base">
                    {job?.status === "queued" || job?.status === "running" ? (
                      <>
                        <s-spinner accessibilityLabel="Generating your preview" />
                        <s-heading>
                          {job.status === "queued"
                            ? "Your preview is queued"
                            : "Creating your scene"}
                        </s-heading>
                        <s-paragraph color="subdued">
                          You can leave this page and come back. Your image is
                          reserved while processing.
                        </s-paragraph>
                      </>
                    ) : job?.status === "failed" ? (
                      <>
                        <s-heading>This scene could not be generated</s-heading>
                        <s-paragraph color="subdued">
                          The image reservation was released. Check your prompt
                          and generate a new preview.
                        </s-paragraph>
                      </>
                    ) : job?.status === "uncertain" ? (
                      <>
                        <s-heading>We need to check this generation</s-heading>
                        <s-paragraph color="subdued">
                          The provider result is uncertain. Your reservation is
                          held to avoid duplicate charges.
                        </s-paragraph>
                        <s-link href="/app/support">
                          Contact support with this generation ID
                        </s-link>
                      </>
                    ) : expired ? (
                      <>
                        <s-heading>This preview has expired</s-heading>
                        <s-paragraph color="subdued">
                          Image files expire after 15 minutes. Its usage remains
                          in your dashboard.
                        </s-paragraph>
                      </>
                    ) : (
                      <>
                        <s-icon type="image" size="base" color="subdued" />
                        <s-heading>Your scene will appear here</s-heading>
                        <s-paragraph color="subdued">
                          Choose a preset, describe the table, and generate your
                          first preview.
                        </s-paragraph>
                      </>
                    )}
                  </s-stack>
                </div>
              )}
            </div>
            {job ? (
              <s-box padding="base">
                <s-stack direction="block" gap="small">
                  <StatusBadge status={job.status} />
                  <s-text color="subdued">
                    Generation {job.id.slice(0, 8)} · {dateTime(job.createdAt)}
                  </s-text>
                </s-stack>
              </s-box>
            ) : null}
          </div>
        </div>
      </s-section>
      <s-section heading="Recent previews" padding="none">
        {jobs.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Description</s-table-header>
              <s-table-header listSlot="labeled">Style</s-table-header>
              <s-table-header listSlot="labeled">Status</s-table-header>
              <s-table-header listSlot="labeled">Created</s-table-header>
              <s-table-header>Preview</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {jobs.map((item) => (
                <s-table-row key={item.id}>
                  <s-table-cell>
                    {item.prompt.length > 80
                      ? `${item.prompt.slice(0, 80)}…`
                      : item.prompt}
                  </s-table-cell>
                  <s-table-cell>{label(item.style)}</s-table-cell>
                  <s-table-cell>
                    <StatusBadge status={item.status} />
                  </s-table-cell>
                  <s-table-cell>{dateTime(item.createdAt)}</s-table-cell>
                  <s-table-cell>
                    <s-button
                      variant="tertiary"
                      onClick={() => setSelectedJobId(item.id)}
                      accessibilityLabel={`View generation ${item.id.slice(0, 8)}`}
                    >
                      View
                    </s-button>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-box padding="base">
            <s-paragraph color="subdued">No generations yet.</s-paragraph>
          </s-box>
        )}
      </s-section>
    </s-page>
  );
}
