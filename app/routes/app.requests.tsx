import {
  data,
  useLoaderData,
  type HeadersFunction,
  type LoaderFunctionArgs,
} from "react-router";
import { requireMerchant } from "../services/access.server";
import {
  listMerchantRequests,
  merchantRequestHeaders,
} from "../services/merchant-requests.server";
import {
  dashboardLinks,
  dateTime,
  DemoBanner,
  StatusBadge,
} from "../components/dashboard-ui";

export const links = dashboardLinks;
export const headers: HeadersFunction = () => merchantRequestHeaders;
export async function loader({ request }: LoaderFunctionArgs) {
  const { shop, demo } = await requireMerchant(request);
  const after = new URL(request.url).searchParams.get("after");
  return data(
    { ...(await listMerchantRequests(shop.id, after)), demo, after },
    { headers: merchantRequestHeaders },
  );
}
export default function Requests() {
  const { jobs, nextCursor, after, demo } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Preview requests" inlineSize="large">
      <s-link slot="breadcrumb-actions" href="/app/studio">
        Preview studio
      </s-link>
      <DemoBanner demo={demo} />
      <s-section>
        <s-paragraph>
          Review shopper submissions and merchant tests for your store. Request
          details and previews are available for 15 minutes; original photos are
          removed after processing. Usage records remain after the content
          expires.
        </s-paragraph>
      </s-section>
      <s-section heading="Request history" padding="none">
        {jobs.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Request</s-table-header>
              <s-table-header listSlot="labeled">Status</s-table-header>
              <s-table-header listSlot="labeled">Created</s-table-header>
              <s-table-header listSlot="labeled">Preview expiry</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {jobs.map((job) => (
                <s-table-row key={job.id}>
                  <s-table-cell>
                    <s-link href={`/app/requests/${job.id}`}>
                      {job.id.slice(0, 8)}
                    </s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <StatusBadge status={job.status} />
                  </s-table-cell>
                  <s-table-cell>{dateTime(job.createdAt)}</s-table-cell>
                  <s-table-cell>{dateTime(job.expiresAt)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-box padding="base">
            <s-paragraph>No requests yet.</s-paragraph>
          </s-box>
        )}
      </s-section>
      <s-stack direction="inline" gap="base">
        {after ? (
          <s-button href="/app/requests">Newest requests</s-button>
        ) : null}
        {nextCursor ? (
          <s-button
            href={`/app/requests?after=${encodeURIComponent(nextCursor)}`}
          >
            Older requests
          </s-button>
        ) : null}
      </s-stack>
    </s-page>
  );
}
