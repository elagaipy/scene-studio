import {
  data,
  Form,
  Link,
  useActionData,
  useLoaderData,
  useNavigation,
} from "react-router";
import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  ShouldRevalidateFunction,
} from "react-router";
import prisma from "../db.server";
import { requireOperator } from "../services/access.server";
import { assertSameOrigin } from "../services/security.server";
import { recheckSubscriptionForOperator } from "../services/billing.server";
import {
  AppError,
  getMerchantDashboard,
  setShopStatus,
} from "../services/core.server";
import {
  count,
  date,
  dateTime,
  label,
  money,
  OperatorNotice,
  OperatorSubmit,
} from "../components/dashboard-ui";

function auditReason(details: string): string | null {
  try {
    const value: unknown = JSON.parse(details);
    if (
      value &&
      typeof value === "object" &&
      "reason" in value &&
      typeof value.reason === "string"
    )
      return value.reason;
  } catch {
    /* Older audit entries can contain plain text. */
  }
  return null;
}

// A held or failed verification can change entitlement and write an audit even
// with a 409/503 action response; refresh these account details in that case.
export const shouldRevalidate: ShouldRevalidateFunction = ({
  formData,
  defaultShouldRevalidate,
}) =>
  formData?.get("intent") === "subscriptionRecheck"
    ? true
    : defaultShouldRevalidate;

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { demo } = await requireOperator(request);
  const id = params.id || "";
  const exists = await prisma.shop.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!exists) throw new Response("Store not found", { status: 404 });
  const [dashboard, total, audit] = await Promise.all([
    getMerchantDashboard(id),
    prisma.usagePeriod.aggregate({
      where: { shopId: id },
      _sum: { succeeded: true, estimatedCents: true },
    }),
    prisma.auditLog.findMany({
      where: { shopId: id },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);
  return {
    ...dashboard,
    totalGenerated: total._sum.succeeded || 0,
    totalEstimatedCents: total._sum.estimatedCents || 0,
    audit,
    demo,
  };
}
export async function action({ request, params }: ActionFunctionArgs) {
  assertSameOrigin(request);
  const { actor, demo } = await requireOperator(request);
  const form = await request.formData(),
    status = String(form.get("status") || ""),
    intent = String(form.get("intent") || "accessStatus");
  if (intent === "subscriptionRecheck") {
    const reason = String(form.get("reason") || "").trim();
    if (demo)
      return data(
        {
          error:
            "Live Shopify subscription rechecks are unavailable in this local preview.",
          success: undefined,
          reasonError: undefined,
          reason,
        },
        { status: 403 },
      );
    if (reason.length < 10 || reason.length > 500)
      return data(
        {
          error: "Enter an audit reason before re-checking this subscription.",
          reasonError:
            "Use 10 to 500 characters to explain why a re-check is needed.",
          reason,
          success: undefined,
        },
        { status: 400 },
      );
    try {
      const result = await recheckSubscriptionForOperator(
        params.id || "",
        actor,
        reason,
      );
      if (result.outcome !== "verified")
        return data(
          {
            error: result.message,
            success: undefined,
            reasonError: undefined,
            reason,
          },
          { status: 409 },
        );
      return {
        success: result.message,
        error: undefined,
        reasonError: undefined,
        reason,
      };
    } catch {
      return data(
        {
          error:
            "We could not verify the subscription in Shopify. Review the account audit log and billing configuration before trying again.",
          success: undefined,
          reasonError: undefined,
          reason,
        },
        { status: 503 },
      );
    }
  }
  if (intent !== "accessStatus")
    return data(
      {
        error: "Choose a supported account action.",
        success: undefined,
        reasonError: undefined,
        reason: "",
      },
      { status: 400 },
    );
  if (!["active", "paused"].includes(status))
    return data(
      {
        error: "Choose active or paused access.",
        success: undefined,
        reasonError: undefined,
        reason: "",
      },
      { status: 400 },
    );
  try {
    await setShopStatus(params.id || "", status, actor);
    return {
      success: `Store access is now ${status}. This does not change or cancel the Shopify subscription.`,
      error: undefined,
      reasonError: undefined,
      reason: "",
    };
  } catch (error) {
    return data(
      {
        error:
          error instanceof AppError
            ? error.message
            : "Store access could not be updated. Try again.",
        success: undefined,
        reasonError: undefined,
        reason: "",
      },
      { status: error instanceof AppError ? error.status : 500 },
    );
  }
}
export default function OperatorShop() {
  const {
    shop,
    plan,
    period,
    usage,
    tickets,
    jobs,
    totalGenerated,
    totalEstimatedCents,
    audit,
    demo,
  } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const submitting = navigation.state === "submitting";
  return (
    <>
      <Link className="op-breadcrumb" to="/operator">
        ← All stores
      </Link>
      <div className="op-page-head">
        <div>
          <p className="op-eyebrow">Account details</p>
          <h1>{shop.name}</h1>
          <p className="op-subtitle">{shop.domain}</p>
        </div>
        <span className={`op-pill op-pill-${shop.status}`}>
          {label(shop.status)}
        </span>
      </div>
      <OperatorNotice error={result?.error} success={result?.success} />
      <div className="op-metrics">
        <div className="op-metric">
          <p>Images this period</p>
          <strong>{count(usage.generated)}</strong>
          <p>{count(usage.reserved)} reserved</p>
        </div>
        <div className="op-metric">
          <p>All-time images</p>
          <strong>{count(totalGenerated)}</strong>
          <p>Successful results only</p>
        </div>
        <div className="op-metric">
          <p>This period extra usage</p>
          <strong>{money(usage.estimatedCents)}</strong>
          <p>{money(totalEstimatedCents)} all time</p>
        </div>
        <div className="op-metric">
          <p>Plan allowance</p>
          <strong>{count(plan.includedImages)}</strong>
          <p>{plan.name} · Included images</p>
        </div>
      </div>
      <div className="op-two-cols">
        <div>
          <section className="op-card" aria-labelledby="account-heading">
            <div className="op-card-head">
              <h2 id="account-heading">Subscription and controls</h2>
            </div>
            <div className="op-card-body">
              <dl className="op-data-list">
                <div>
                  <dt>Plan</dt>
                  <dd>{plan.name}</dd>
                </div>
                <div>
                  <dt>Subscription status</dt>
                  <dd>{label(shop.subscriptionStatus)}</dd>
                </div>
                <div>
                  <dt>Billing period</dt>
                  <dd>
                    {date(period.start)} – {date(period.end)}
                  </dd>
                </div>
                <div>
                  <dt>Subscription last checked</dt>
                  <dd>{dateTime(shop.subscriptionSyncedAt)}</dd>
                </div>
                <div>
                  <dt>Image limit</dt>
                  <dd>{count(shop.imageLimit)} per period</dd>
                </div>
                <div>
                  <dt>Extra usage budget</dt>
                  <dd>{money(shop.budgetCents)}</dd>
                </div>
                <div>
                  <dt>Extra usage</dt>
                  <dd>{shop.overageEnabled ? "Enabled" : "Off"}</dd>
                </div>
                <div>
                  <dt>Shopper generation</dt>
                  <dd>{shop.widgetEnabled ? "Enabled" : "Off"}</dd>
                </div>
              </dl>
              <hr className="op-divider" />
              <h2 id="subscription-recheck-heading">
                Re-check Shopify subscription
              </h2>
              <p className="op-subtitle">
                Check the current subscription and usage period in Shopify. A
                verified result preserves any operator pause and the current
                widget setting. Usage holds require review before access can
                continue.
              </p>
              {demo ? (
                <p className="op-notice" role="status">
                  Live Shopify subscription rechecks are unavailable in this
                  local preview.
                </p>
              ) : null}
              <Form
                method="post"
                className="op-form"
                aria-labelledby="subscription-recheck-heading"
              >
                <input
                  type="hidden"
                  name="intent"
                  value="subscriptionRecheck"
                />
                <label
                  className="op-field"
                  htmlFor="subscription-recheck-reason"
                >
                  Reason for this re-check
                  <textarea
                    id="subscription-recheck-reason"
                    name="reason"
                    defaultValue={result?.reason || ""}
                    minLength={10}
                    maxLength={500}
                    rows={3}
                    required
                    disabled={demo}
                    aria-invalid={Boolean(result?.reasonError)}
                    aria-describedby="subscription-recheck-hint"
                  />
                  <small id="subscription-recheck-hint">
                    {result?.reasonError ||
                      "Required. This reason and the result are saved in the account audit log."}
                  </small>
                </label>
                <button
                  className="op-button"
                  type="submit"
                  disabled={demo || submitting}
                >
                  {submitting &&
                  navigation.formData?.get("intent") === "subscriptionRecheck"
                    ? "Checking Shopify…"
                    : "Re-check subscription"}
                </button>
              </Form>
            </div>
          </section>
          <section
            className="op-card"
            aria-labelledby="account-tickets-heading"
          >
            <div className="op-card-head">
              <h2 id="account-tickets-heading">Support conversations</h2>
            </div>
            {tickets.length ? (
              <div className="op-table-wrap">
                <table className="op-table">
                  <thead>
                    <tr>
                      <th scope="col">Subject</th>
                      <th scope="col">Status</th>
                      <th scope="col">Updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tickets.map((ticket) => (
                      <tr key={ticket.id}>
                        <td>
                          <Link to={`/operator/tickets/${ticket.id}`}>
                            {ticket.subject}
                          </Link>
                        </td>
                        <td>
                          <span className={`op-pill op-pill-${ticket.status}`}>
                            {label(ticket.status)}
                          </span>
                        </td>
                        <td>{dateTime(ticket.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="op-empty">No support tickets for this store.</div>
            )}
          </section>
        </div>
        <aside>
          <section className="op-card" aria-labelledby="access-heading">
            <div className="op-card-head">
              <h2 id="access-heading">Manage store access</h2>
            </div>
            <div className="op-card-body">
              <p className="op-subtitle">
                Pausing stops new generation and cancels queued jobs. Requests
                already with the provider need reconciliation. Subscription
                billing stays under Shopify control.
              </p>
              <hr className="op-divider" />
              {shop.status === "uninstalled" ? (
                <p className="op-subtitle">
                  This store must reinstall the app before access can be
                  restored.
                </p>
              ) : (
                <Form method="post" className="op-form">
                  <input type="hidden" name="intent" value="accessStatus" />
                  <label className="op-field" htmlFor="access-status">
                    Generation access
                    <select
                      name="status"
                      id="access-status"
                      defaultValue={shop.status}
                    >
                      <option value="active">Active</option>
                      <option value="paused">Paused</option>
                    </select>
                  </label>
                  <OperatorSubmit>Save access</OperatorSubmit>
                </Form>
              )}
            </div>
          </section>
          <section className="op-card" aria-labelledby="audit-heading">
            <div className="op-card-head">
              <h2 id="audit-heading">Recent account changes</h2>
            </div>
            <div className="op-card-body">
              {audit.length ? (
                <div className="op-form">
                  {audit.map((entry) => (
                    <div key={entry.id}>
                      <strong>
                        {label(entry.action.replaceAll(".", " "))}
                      </strong>
                      <span className="op-domain">
                        {entry.actor} · {dateTime(entry.createdAt)}
                      </span>
                      {auditReason(entry.details) ? (
                        <span className="op-domain">
                          Reason: {auditReason(entry.details)}
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="op-subtitle">No access changes recorded.</p>
              )}
            </div>
          </section>
        </aside>
      </div>
      <section className="op-card" aria-labelledby="store-jobs-heading">
        <div className="op-card-head">
          <h2 id="store-jobs-heading">Recent generation requests</h2>
        </div>
        {jobs.length ? (
          <div className="op-table-wrap">
            <table className="op-table">
              <thead>
                <tr>
                  <th scope="col">Generation ID</th>
                  <th scope="col">Style</th>
                  <th scope="col">Status</th>
                  <th scope="col">Created</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td>
                      <code>{job.id}</code>
                      {job.failure ? (
                        <span className="op-domain">{job.failure}</span>
                      ) : null}
                    </td>
                    <td>{label(job.style)}</td>
                    <td>
                      <span className={`op-pill op-pill-${job.status}`}>
                        {label(job.status)}
                      </span>
                    </td>
                    <td>{dateTime(job.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="op-empty">No generations for this store.</div>
        )}
      </section>
    </>
  );
}
