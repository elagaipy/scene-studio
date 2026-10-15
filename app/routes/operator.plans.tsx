import { useEffect, useRef } from "react";
import {
  Form,
  Link,
  useActionData,
  useLoaderData,
  useNavigation,
} from "react-router";
import { count, date, OperatorNotice } from "../components/dashboard-ui";
import { OperatorEmpty, OperatorIcon } from "../components/operator-ui";
import { loader, action } from "../services/operator-plans-page.server";
import styles from "../styles/operator-plans.css?url";
export { loader, action };
export const meta = () => [{ title: "Custom plans · Scene Studio Admin" }];
export const links = () => [{ rel: "stylesheet", href: styles }];

export default function OperatorPlans() {
  const { plans, demo } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const active = plans.filter((plan) => !plan.archivedAt);
  const archived = plans.filter((plan) => plan.archivedAt);
  const notice = useRef<HTMLDivElement>(null);
  const createForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (result?.error) notice.current?.focus();
    if (result?.success && result.intent === "create")
      createForm.current?.reset();
  }, [result]);
  return (
    <>
      <div className="op-page-head">
        <div>
          <p className="op-eyebrow">Merchant allowances</p>
          <h1>Custom plans</h1>
          <p className="op-subtitle">
            Create a free image allowance, then activate it for a merchant.
          </p>
        </div>
        <Link className="op-button op-button-quiet" to="/operator#merchants">
          Choose a merchant <OperatorIcon name="arrow" />
        </Link>
      </div>
      <div ref={notice} tabIndex={-1} className="op-plan-notice">
        <OperatorNotice error={result?.error} success={result?.success} />
        {result?.fields ? (
          <ul className="op-plan-errors">
            {Object.entries(result.fields).map(([field, message]) => (
              <li key={field}>
                <a
                  href={`#plan-${field}`}
                  onClick={() =>
                    document.getElementById(`plan-${field}`)?.focus()
                  }
                >
                  {message}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="op-plan-info">
        <span className="op-plan-info-icon">
          <OperatorIcon name="images" />
        </span>
        <div>
          <strong>Free to the merchant. You cover the AI provider costs.</strong>
          <p>
            Each activation has a fixed image limit and expiry. It does not
            renew automatically or cancel an existing Shopify subscription.
          </p>
        </div>
      </div>
      <div className="op-plan-layout">
        <section className="op-card" aria-labelledby="plan-library-heading">
          <div className="op-card-head">
            <div>
              <h2 id="plan-library-heading">Plan library</h2>
              <p className="op-subtitle">
                {count(active.length)} {active.length === 1 ? "plan" : "plans"}{" "}
                available to activate
              </p>
            </div>
            <span className="op-pill op-pill-active">Free allowances</span>
          </div>
          {active.length ? (
            <div className="op-plan-library">
              {active.map((plan) => (
                <article className="op-plan-template" key={plan.id}>
                  <div className="op-plan-template-heading">
                    <h3>{plan.name}</h3>
                    <span className="op-plan-free">$0</span>
                  </div>
                  {plan.description ? (
                    <p className="op-subtitle op-plan-description">
                      {plan.description}
                    </p>
                  ) : null}
                  <dl className="op-plan-facts">
                    <div>
                      <dt>Included images</dt>
                      <dd>{count(plan.includedImages)}</dd>
                    </div>
                    <div>
                      <dt>New allowance window</dt>
                      <dd>
                        {count(plan.durationDays)}{" "}
                        {plan.durationDays === 1 ? "day" : "days"}
                      </dd>
                    </div>
                  </dl>
                  <div className="op-plan-template-footer">
                    <Link to="/operator#merchants">
                      Activate for a merchant <span aria-hidden="true">→</span>
                    </Link>
                    <small>Created {date(plan.createdAt)}</small>
                  </div>
                  <details className="op-plan-archive">
                    <summary>Archive plan</summary>
                    <p>
                      This hides the plan from future activations. Existing
                      merchant allowances keep their original expiry.
                    </p>
                    <Form method="post" className="op-form">
                      <input type="hidden" name="intent" value="archive" />
                      <input type="hidden" name="planId" value={plan.id} />
                      <label className="op-plan-check">
                        <input
                          type="checkbox"
                          name="confirmed"
                          value="yes"
                          required
                          disabled={demo || busy}
                        />
                        <span>Hide this plan from future activations</span>
                      </label>
                      <button
                        className="op-button op-button-quiet"
                        type="submit"
                        disabled={demo || busy}
                      >
                        {busy && navigation.formData?.get("planId") === plan.id
                          ? "Archiving…"
                          : "Archive plan"}
                      </button>
                    </Form>
                  </details>
                </article>
              ))}
            </div>
          ) : (
            <OperatorEmpty
              icon="images"
              title="Your first custom plan starts here"
            >
              Choose an image allowance and duration in the form. Then open a
              merchant account to activate it.
            </OperatorEmpty>
          )}
          {archived.length ? (
            <details className="op-plan-archived">
              <summary>Archived plans ({count(archived.length)})</summary>
              <ul>
                {archived.map((plan) => (
                  <li key={plan.id}>
                    <span>
                      <strong>{plan.name}</strong>
                      <small>
                        {count(plan.includedImages)} images ·{" "}
                        {count(plan.durationDays)} days
                      </small>
                    </span>
                    <span className="op-pill">Archived</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
        <aside>
          <section className="op-card" aria-labelledby="new-plan-heading">
            <div className="op-card-head">
              <div>
                <h2 id="new-plan-heading">Create a custom plan</h2>
                <p className="op-subtitle">
                  Save a reusable allowance for your merchants.
                </p>
              </div>
            </div>
            <div className="op-card-body">
              {demo ? (
                <p className="op-notice">
                  Create and archive plans in your live admin account.
                </p>
              ) : null}
              <Form
                ref={createForm}
                method="post"
                className="op-form"
                aria-labelledby="new-plan-heading"
              >
                <input type="hidden" name="intent" value="create" />
                <label className="op-field" htmlFor="plan-name">
                  Plan name
                  <input
                    id="plan-name"
                    name="name"
                    type="text"
                    required
                    maxLength={80}
                    autoComplete="off"
                    placeholder="For example, Launch partner"
                    defaultValue={result?.values?.name || ""}
                    disabled={demo}
                    aria-invalid={Boolean(result?.fields?.name)}
                    aria-describedby="plan-name-hint"
                  />
                  <small id="plan-name-hint">
                    {result?.fields?.name ||
                      "Shown to the merchant when this allowance is active."}
                  </small>
                </label>
                <label className="op-field" htmlFor="plan-description">
                  Description{" "}
                  <span className="op-plan-optional">(optional)</span>
                  <textarea
                    id="plan-description"
                    name="description"
                    rows={3}
                    maxLength={500}
                    defaultValue={result?.values?.description || ""}
                    disabled={demo}
                    aria-invalid={Boolean(result?.fields?.description)}
                    aria-describedby="plan-description-hint"
                  />
                  <small id="plan-description-hint">
                    {result?.fields?.description ||
                      "Describe the offer in up to 500 characters."}
                  </small>
                </label>
                <div className="op-plan-input-grid">
                  <label className="op-field" htmlFor="plan-includedImages">
                    Included images
                    <input
                      id="plan-includedImages"
                      name="includedImages"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={100000}
                      step={1}
                      required
                      defaultValue={result?.values?.includedImages || "100"}
                      disabled={demo}
                      aria-invalid={Boolean(result?.fields?.includedImages)}
                      aria-describedby="plan-images-hint"
                    />
                    <small id="plan-images-hint">
                      {result?.fields?.includedImages || "1 to 100,000 images"}
                    </small>
                  </label>
                  <label className="op-field" htmlFor="plan-durationDays">
                    Duration in days
                    <input
                      id="plan-durationDays"
                      name="durationDays"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={365}
                      step={1}
                      required
                      defaultValue={result?.values?.durationDays || "30"}
                      disabled={demo}
                      aria-invalid={Boolean(result?.fields?.durationDays)}
                      aria-describedby="plan-duration-hint"
                    />
                    <small id="plan-duration-hint">
                      {result?.fields?.durationDays || "1 to 365 days"}
                    </small>
                  </label>
                </div>
                <p className="op-plan-form-note">
                  Plan details are fixed after creation. Create a new plan if
                  you need a different allowance.
                </p>
                <button
                  className="op-button op-plan-full-button"
                  type="submit"
                  disabled={demo || busy}
                >
                  {busy && navigation.formData?.get("intent") === "create"
                    ? "Creating plan…"
                    : "Create free plan"}
                </button>
              </Form>
            </div>
          </section>
          <div className="op-plan-how">
            <h2>From plan to merchant</h2>
            <ol>
              <li>Create a plan with an image limit and duration.</li>
              <li>Open the merchant from your merchant list.</li>
              <li>Choose the plan, add a reason, and activate it.</li>
            </ol>
            <p>
              Account pauses, image reconciliation holds, and the merchant’s own
              image limit still apply.
            </p>
          </div>
        </aside>
      </div>
    </>
  );
}
