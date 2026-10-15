import { useEffect, useRef, useState } from "react";
import {
  Form,
  Link,
  useActionData,
  useLoaderData,
  useNavigation,
  type ShouldRevalidateFunction,
} from "react-router";
import {
  count,
  date,
  dateTime,
  label,
  money,
  OperatorNotice,
  OperatorSubmit,
} from "../components/dashboard-ui";
import { loader, action } from "../services/operator-shop-page.server";
import { getPlan } from "../domain/plans";
import planStyles from "../styles/operator-plans.css?url";
export { loader, action };
export const meta = () => [{ title: "Merchant account · Scene Studio Admin" }];
export const links = () => [{ rel: "stylesheet", href: planStyles }];
// A held or failed verification can change entitlement and write an audit even
// with a 409/503 action response. Allowance conflicts also need fresh state.
export const shouldRevalidate: ShouldRevalidateFunction = ({
  formData,
  defaultShouldRevalidate,
}) =>
  ["subscriptionRecheck", "customPlanActivate", "customPlanRevoke"].includes(
    String(formData?.get("intent") || ""),
  )
    ? true
    : defaultShouldRevalidate;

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
    if (
      value &&
      typeof value === "object" &&
      "request" in value &&
      value.request &&
      typeof value.request === "object" &&
      "reason" in value.request &&
      typeof value.request.reason === "string"
    )
      return value.request.reason;
  } catch {
    /* Older audit entries can contain plain text. */
  }
  return null;
}

export default function OperatorShop() {
  const {
    shop,
    plan,
    usage,
    tickets,
    jobs,
    totalGenerated,
    totalEstimatedCents,
    audit,
    demo,
    customPlans,
    allowanceRequestKey,
    revokeRequestKey,
  } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const submitting = navigation.state !== "idle";
  const notice = useRef<HTMLDivElement>(null);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const selectedPlan = customPlans.plans.find(
    (item) => item.id === selectedPlanId,
  );
  const allowanceResult =
    result && "allowanceIntent" in result ? result : undefined;
  const activeAllowance = customPlans.activeAssignment;
  const allowanceWindow = customPlans.window;
  useEffect(() => {
    if (result?.error) notice.current?.focus();
  }, [result]);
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
      <div ref={notice} tabIndex={-1} className="op-plan-notice">
        <OperatorNotice error={result?.error} success={result?.success} />
      </div>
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
          <section
            className="op-card"
            aria-labelledby="custom-allowance-heading"
          >
            <div className="op-card-head">
              <div>
                <h2 id="custom-allowance-heading">Custom image allowance</h2>
                <p className="op-subtitle">
                  A free allowance you manage for this merchant.
                </p>
              </div>
              <Link to="/operator/plans">Manage plans</Link>
            </div>
            <div className="op-card-body">
              {activeAllowance ? (
                <div className="op-plan-current">
                  <div className="op-plan-current-head">
                    <h3>{activeAllowance.name}</h3>
                    <span className="op-pill op-pill-active">
                      Active · Free
                    </span>
                  </div>
                  <dl className="op-plan-facts">
                    <div>
                      <dt>Image allowance</dt>
                      <dd>{count(activeAllowance.includedImages)}</dd>
                    </div>
                    <div>
                      <dt>Remaining in this allowance</dt>
                      <dd>
                        {count(
                          Math.max(
                            0,
                            activeAllowance.includedImages -
                              (allowanceWindow?.generated || 0) -
                              (allowanceWindow?.reserved || 0),
                          ),
                        )}
                      </dd>
                    </div>
                  </dl>
                  <p>
                    Expires {dateTime(activeAllowance.endsAt)}. No automatic
                    renewal.
                  </p>
                  <p>
                    {count(allowanceWindow?.generated || 0)} generated ·{" "}
                    {count(allowanceWindow?.reserved || 0)} reserved in this
                    allowance window.
                  </p>
                </div>
              ) : (
                <p className="op-plan-window">
                  No custom allowance is active. Activate a saved plan below to
                  give this merchant a free image allowance.
                </p>
              )}
              <p className="op-plan-window">
                <strong>
                  Free to the merchant. AI provider costs are paid by you.
                </strong>
                <br />
                This does not cancel an existing Shopify subscription. The
                merchant’s image limit of {count(shop.imageLimit)}, account
                pauses, and image reconciliation holds still apply.
              </p>
              {allowanceWindow ? (
                <p className="op-plan-form-note">
                  The current allowance window ends{" "}
                  {dateTime(allowanceWindow.endsAt)}. Activating another plan
                  keeps that expiry and the {count(allowanceWindow.generated)}{" "}
                  generated + {count(allowanceWindow.reserved)} reserved images.
                  The selected plan sets the total limit; it does not add
                  another image balance.
                </p>
              ) : null}
              <hr className="op-divider" />
              {shop.status === "uninstalled" ? (
                <p className="op-subtitle">
                  This store must reinstall the app before a custom allowance
                  can be activated.
                </p>
              ) : customPlans.plans.length ? (
                <Form
                  key={`activate-${allowanceRequestKey}`}
                  method="post"
                  className="op-form"
                  aria-label="Activate a custom image allowance"
                >
                  <input
                    type="hidden"
                    name="intent"
                    value="customPlanActivate"
                  />
                  <input
                    type="hidden"
                    name="requestKey"
                    value={allowanceRequestKey}
                  />
                  <input
                    type="hidden"
                    name="expectedUpdatedAt"
                    value={new Date(shop.updatedAt).toISOString()}
                  />
                  <label className="op-field" htmlFor="allowance-plan">
                    Choose a custom plan
                    <select
                      id="allowance-plan"
                      name="planId"
                      required
                      value={selectedPlanId}
                      onChange={(event) =>
                        setSelectedPlanId(event.currentTarget.value)
                      }
                      disabled={submitting}
                    >
                      <option value="" disabled>
                        Select a free plan
                      </option>
                      {customPlans.plans.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} — {count(item.includedImages)} images /{" "}
                          {count(item.durationDays)} days
                        </option>
                      ))}
                    </select>
                  </label>
                  {selectedPlan ? (
                    <div className="op-plan-selection" role="status">
                      <strong>
                        {selectedPlan.name}:{" "}
                        {count(selectedPlan.includedImages)} images
                      </strong>
                      <p>
                        {allowanceWindow
                          ? `Uses the current window, ending ${dateTime(allowanceWindow.endsAt)}.`
                          : `Valid for ${count(selectedPlan.durationDays)} days from activation. No automatic renewal.`}
                      </p>
                      {allowanceWindow ? (
                        <p>
                          {count(
                            Math.max(
                              0,
                              selectedPlan.includedImages -
                                allowanceWindow.generated -
                                allowanceWindow.reserved,
                            ),
                          )}{" "}
                          images would remain after existing usage and
                          reservations.
                        </p>
                      ) : null}
                      <p>
                        Merchant image limit stays at {count(shop.imageLimit)}.
                        The merchant can adjust it in their usage controls.
                      </p>
                    </div>
                  ) : null}
                  <label
                    className="op-field"
                    htmlFor="allowance-activate-reason"
                  >
                    Reason for this allowance
                    <textarea
                      id="allowance-activate-reason"
                      name="allowanceReason"
                      rows={3}
                      required
                      minLength={3}
                      maxLength={500}
                      defaultValue={
                        allowanceResult?.allowanceIntent ===
                        "customPlanActivate"
                          ? allowanceResult.allowanceReason
                          : ""
                      }
                      disabled={submitting}
                      aria-invalid={Boolean(
                        allowanceResult?.allowanceIntent ===
                          "customPlanActivate" &&
                        allowanceResult.allowanceReasonError,
                      )}
                      aria-describedby="allowance-activate-hint"
                    />
                    <small
                      id="allowance-activate-hint"
                      className={
                        allowanceResult?.allowanceIntent ===
                          "customPlanActivate" &&
                        allowanceResult.allowanceReasonError
                          ? "op-plan-inline-error"
                          : undefined
                      }
                    >
                      {(allowanceResult?.allowanceIntent ===
                        "customPlanActivate" &&
                        allowanceResult.allowanceReasonError) ||
                        "Required. This reason is saved in the account history."}
                    </small>
                  </label>
                  <button
                    className="op-button"
                    type="submit"
                    disabled={submitting || !selectedPlanId}
                  >
                    {submitting &&
                    navigation.formData?.get("intent") === "customPlanActivate"
                      ? "Activating allowance…"
                      : activeAllowance
                        ? "Replace free allowance"
                        : "Activate free plan"}
                  </button>
                </Form>
              ) : (
                <p className="op-subtitle">
                  <Link to="/operator/plans">Create a custom plan</Link> to
                  activate an allowance for this merchant.
                </p>
              )}
              {activeAllowance ? (
                <details className="op-plan-archive">
                  <summary>Revoke this allowance</summary>
                  <p>
                    Stops new requests from using this free allowance. The
                    merchant’s Shopify subscription terms stay unchanged.
                    In-progress image requests must finish or be reviewed first.
                  </p>
                  <Form
                    key={`revoke-${revokeRequestKey}`}
                    method="post"
                    className="op-form"
                    aria-label="Revoke custom image allowance"
                  >
                    <input
                      type="hidden"
                      name="intent"
                      value="customPlanRevoke"
                    />
                    <input
                      type="hidden"
                      name="assignmentId"
                      value={activeAllowance.id}
                    />
                    <input
                      type="hidden"
                      name="requestKey"
                      value={revokeRequestKey}
                    />
                    <input
                      type="hidden"
                      name="expectedUpdatedAt"
                      value={new Date(shop.updatedAt).toISOString()}
                    />
                    <label
                      className="op-field"
                      htmlFor="allowance-revoke-reason"
                    >
                      Reason for revoking
                      <textarea
                        id="allowance-revoke-reason"
                        name="allowanceReason"
                        rows={2}
                        required
                        minLength={3}
                        maxLength={500}
                        defaultValue={
                          allowanceResult?.allowanceIntent ===
                          "customPlanRevoke"
                            ? allowanceResult.allowanceReason
                            : ""
                        }
                        disabled={submitting}
                        aria-describedby="allowance-revoke-hint"
                        aria-invalid={Boolean(
                          allowanceResult?.allowanceIntent ===
                            "customPlanRevoke" &&
                          allowanceResult.allowanceReasonError,
                        )}
                      />
                      <small
                        id="allowance-revoke-hint"
                        className={
                          allowanceResult?.allowanceIntent ===
                            "customPlanRevoke" &&
                          allowanceResult.allowanceReasonError
                            ? "op-plan-inline-error"
                            : undefined
                        }
                      >
                        {(allowanceResult?.allowanceIntent ===
                          "customPlanRevoke" &&
                          allowanceResult.allowanceReasonError) ||
                          "Required. This reason is saved in the account history."}
                      </small>
                    </label>
                    <label className="op-plan-check">
                      <input
                        type="checkbox"
                        name="confirmed"
                        value="yes"
                        required
                        disabled={submitting}
                      />
                      <span>Revoke this merchant’s custom allowance</span>
                    </label>
                    <button
                      className="op-button op-button-quiet"
                      type="submit"
                      disabled={submitting}
                    >
                      {submitting &&
                      navigation.formData?.get("intent") === "customPlanRevoke"
                        ? "Revoking allowance…"
                        : "Revoke allowance"}
                    </button>
                  </Form>
                </details>
              ) : null}
              {customPlans.assignments.length ? (
                <details className="op-plan-history">
                  <summary>
                    Allowance history ({count(customPlans.assignments.length)})
                  </summary>
                  <ul>
                    {customPlans.assignments.map((assignment) => (
                      <li key={assignment.id}>
                        <div className="op-plan-history-title">
                          <strong>{assignment.name}</strong>
                          <span
                            className={`op-pill${assignment.id === activeAllowance?.id ? " op-pill-active" : ""}`}
                          >
                            {assignment.id === activeAllowance?.id
                              ? "Active"
                              : assignment.status === "active"
                                ? "Expired"
                                : label(assignment.status)}
                          </span>
                        </div>
                        <p>
                          {count(assignment.includedImages)} images ·{" "}
                          {dateTime(assignment.startsAt)} –{" "}
                          {dateTime(assignment.endsAt)}
                        </p>
                        <p>
                          Activated by {assignment.actor} ·{" "}
                          {dateTime(assignment.createdAt)}
                        </p>
                        <p>Reason: {assignment.reason}</p>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          </section>

          <section className="op-card" aria-labelledby="account-heading">
            <div className="op-card-head">
              <h2 id="account-heading">Subscription and controls</h2>
            </div>
            <div className="op-card-body">
              <dl className="op-data-list">
                <div>
                  <dt>Shopify plan</dt>
                  <dd>{getPlan(shop.planKey).name}</dd>
                </div>
                <div>
                  <dt>Shopify subscription status</dt>
                  <dd>{label(shop.subscriptionStatus)}</dd>
                </div>
                <div>
                  <dt>Shopify billing period</dt>
                  <dd>
                    {date(shop.periodStart)} – {date(shop.periodEnd)}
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
