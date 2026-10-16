import { useEffect, useState } from "react";
import {
  data,
  useLoaderData,
  type HeadersFunction,
  type LoaderFunctionArgs,
} from "react-router";
import { requireMerchant } from "../services/access.server";
import {
  getMerchantRequest,
  merchantRequestHeaders,
} from "../services/merchant-requests.server";
import {
  dashboardLinks,
  dateTime,
  DemoBanner,
  label,
  StatusBadge,
} from "../components/dashboard-ui";

export const links = dashboardLinks;
export const headers: HeadersFunction = () => merchantRequestHeaders;
export async function loader({ request, params }: LoaderFunctionArgs) {
  const { shop, demo } = await requireMerchant(request);
  return data(
    { job: await getMerchantRequest(shop.id, params.id), demo },
    { headers: merchantRequestHeaders },
  );
}

function PrivateImage({
  id,
  kind,
  alt,
}: {
  id: string;
  kind: "source" | "output";
  alt: string;
}) {
  const [url, setUrl] = useState<string>();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl: string | undefined;
    // App Bridge attaches the Shopify session token to same-origin fetch calls.
    void fetch(`/app/request-media/${id}?kind=${kind}`, {
      cache: "no-store",
      signal: abort.signal,
    })
      .then(async (response) => {
        if (
          !response.ok ||
          !response.headers.get("content-type")?.startsWith("image/")
        )
          throw new Error("unavailable");
        const blob = await response.blob();
        if (abort.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!abort.signal.aborted) setUnavailable(true);
      });
    return () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, kind]);
  if (unavailable)
    return (
      <s-paragraph>This temporary image is no longer available.</s-paragraph>
    );
  return url ? (
    <img
      src={url}
      alt={alt}
      width={1024}
      height={1024}
      style={{ maxWidth: "100%", height: "auto" }}
    />
  ) : (
    <s-spinner accessibilityLabel="Loading private image" />
  );
}

export default function RequestDetails() {
  const { job, demo } = useLoaderData<typeof loader>();
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const expired =
    !job.retained ||
    !job.expiresAt ||
    new Date(job.expiresAt).getTime() <= currentTime;
  useEffect(() => {
    const end = job.expiresAt ? new Date(job.expiresAt).getTime() : 0;
    if (!job.retained) return;
    const timer = setTimeout(
      () => setCurrentTime(Date.now()),
      Math.max(0, end - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [job.expiresAt, job.retained]);
  const details = expired ? null : job.details;
  return (
    <s-page heading="Preview request" inlineSize="large">
      <s-link slot="breadcrumb-actions" href="/app/requests">
        Preview requests
      </s-link>
      <DemoBanner demo={demo} />
      <s-section heading={`Request ${job.id.slice(0, 8)}`}>
        <s-stack direction="block" gap="base">
          <StatusBadge status={job.status} />
          <s-paragraph>
            Created {dateTime(job.createdAt)} · Preview expiry{" "}
            {dateTime(job.expiresAt)}
          </s-paragraph>
          <s-text color="subdued">Reference: {job.id}</s-text>
        </s-stack>
      </s-section>
      {details ? (
        <>
          <s-section heading={details.kind}>
            <s-stack direction="block" gap="base">
              <s-paragraph>
                <strong>Styling request:</strong> {details.prompt}
              </s-paragraph>
              <s-paragraph>
                <strong>Style:</strong> {label(details.style)}
              </s-paragraph>
              <s-paragraph>
                <strong>Approximate table width:</strong>{" "}
                {details.tableWidth === null
                  ? "Not supplied"
                  : `${details.tableWidth} cm`}
              </s-paragraph>
              <s-paragraph>
                <strong>Image provider:</strong> {details.provider}
              </s-paragraph>
              <s-paragraph>
                <strong>Photo consent:</strong>{" "}
                {details.hasTablePhoto
                  ? details.photoConsent
                    ? "Confirmed for this request"
                    : "Not recorded"
                  : "No photo submitted"}
              </s-paragraph>
            </s-stack>
          </s-section>
          <s-section heading="Selected products">
            {details.products.length ? (
              <s-unordered-list>
                {details.products.map((product) => (
                  <s-list-item key={product.variantId}>
                    {product.quantity} × {product.title} · {product.variantId}
                  </s-list-item>
                ))}
              </s-unordered-list>
            ) : (
              <s-paragraph>No catalog products selected.</s-paragraph>
            )}
          </s-section>
          <s-section heading="Temporary images">
            <s-paragraph>
              Only your store can access these images through this page.
              Original photos are deleted after processing. Preview access
              expires 15 minutes after the request; no additional copy is stored
              for this dashboard.
            </s-paragraph>
            <div className="ss-columns">
              <div>
                <h3>Submitted photo</h3>
                {details.sourceAvailable ? (
                  <PrivateImage
                    id={job.id}
                    key={`source:${job.id}`}
                    kind="source"
                    alt="Original photo submitted for this preview request"
                  />
                ) : (
                  <s-paragraph>
                    {details.hasTablePhoto
                      ? "The original photo has been removed after processing."
                      : "No photo submitted."}
                  </s-paragraph>
                )}
              </div>
              <div>
                <h3>Generated preview</h3>
                {details.outputAvailable ? (
                  <PrivateImage
                    id={job.id}
                    key={`output:${job.id}`}
                    kind="output"
                    alt="AI-generated preview for this request"
                  />
                ) : (
                  <s-paragraph>No completed preview is available.</s-paragraph>
                )}
              </div>
            </div>
          </s-section>
        </>
      ) : (
        <s-section heading="Request content expired">
          <s-paragraph>
            The temporary request details and images are no longer accessible.
            Generation status and usage totals remain available.
          </s-paragraph>
        </s-section>
      )}
    </s-page>
  );
}
