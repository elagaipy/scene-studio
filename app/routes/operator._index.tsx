import { Form, Link, useLoaderData } from "react-router";
import type { LoaderFunctionArgs } from "react-router";
import { requireOperator } from "../services/access.server";
import { getOperatorDashboard } from "../services/core.server";
import { getPlan } from "../domain/plans";
import { count, dateTime, label, money } from "../components/dashboard-ui";

export async function loader({ request }: LoaderFunctionArgs) {
  await requireOperator(request);
  const query = new URL(request.url).searchParams.get("q")?.slice(0, 150) || "";
  return { ...(await getOperatorDashboard(query)), query };
}
export default function OperatorOverview() {
  const { totals, shops, tickets, recentJobs, query } =
    useLoaderData<typeof loader>();
  return (
    <>
      <div className="op-page-head">
        <div>
          <p className="op-eyebrow">Store operations</p>
          <h1>A clear view of every account</h1>
          <p className="op-subtitle">
            Monitor generation, manage store access, and keep support
            conversations moving.
          </p>
        </div>
        <a className="op-button op-button-quiet" href="#support-queue">
          View support queue
        </a>
      </div>
      <div className="op-metrics">
        <div className="op-metric">
          <p>Installed stores</p>
          <strong>{count(totals.shops)}</strong>
          <p>{count(totals.activeShops)} active · All accounts</p>
        </div>
        <div className="op-metric">
          <p>Successful images</p>
          <strong>{count(totals.generated)}</strong>
          <p>{count(totals.reserved)} currently reserved · All time</p>
        </div>
        <div className="op-metric">
          <p>Estimated extra usage</p>
          <strong>{money(totals.estimatedCents)}</strong>
          <p>All periods · Excludes plan fees</p>
        </div>
        <div className="op-metric">
          <p>Open support tickets</p>
          <strong>{count(totals.openTickets)}</strong>
          <p>Open or waiting for a response</p>
        </div>
      </div>
      <section className="op-card" aria-labelledby="stores-heading">
        <div className="op-card-head">
          <div>
            <h2 id="stores-heading">Stores and subscribers</h2>
            <p className="op-subtitle">
              Latest 200 matching stores. Totals above include all accounts.
            </p>
          </div>
        </div>
        <div className="op-card-body">
          <Form method="get" className="op-toolbar" role="search">
            <label className="op-field" htmlFor="store-search">
              Find a store
              <input
                type="search"
                name="q"
                id="store-search"
                defaultValue={query}
                placeholder="Store name or myshopify.com domain"
                maxLength={150}
              />
            </label>
            <button className="op-button" type="submit">
              Search stores
            </button>
            {query ? (
              <Link className="op-button op-button-quiet" to="/operator">
                Clear
              </Link>
            ) : null}
          </Form>
        </div>
        {shops.length ? (
          <div className="op-table-wrap">
            <table className="op-table">
              <thead>
                <tr>
                  <th scope="col">Store</th>
                  <th scope="col">Plan</th>
                  <th scope="col">Access</th>
                  <th scope="col" className="op-numeric">
                    This period
                  </th>
                  <th scope="col" className="op-numeric">
                    All time
                  </th>
                  <th scope="col" className="op-numeric">
                    Open tickets
                  </th>
                </tr>
              </thead>
              <tbody>
                {shops.map((shop) => (
                  <tr key={shop.id}>
                    <td>
                      <Link to={`/operator/shops/${shop.id}`}>
                        <strong>{shop.name}</strong>
                      </Link>
                      <span className="op-domain">{shop.domain}</span>
                    </td>
                    <td>
                      {getPlan(shop.planKey).name}
                      <span className="op-domain">
                        {label(shop.subscriptionStatus)}
                      </span>
                    </td>
                    <td>
                      <span className={`op-pill op-pill-${shop.status}`}>
                        {label(shop.status)}
                      </span>
                    </td>
                    <td className="op-numeric">
                      {count(shop.currentPeriod?.succeeded || 0)}
                      <span className="op-domain">
                        {count(shop.currentPeriod?.reserved || 0)} reserved
                      </span>
                    </td>
                    <td className="op-numeric">{count(shop.totalGenerated)}</td>
                    <td className="op-numeric">{count(shop.openTickets)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="op-empty">
            <strong>
              {query
                ? "No stores match this search"
                : "No stores installed yet"}
            </strong>
            {query
              ? "Try a store name or a shorter domain."
              : "Installed merchant accounts will appear here."}
          </div>
        )}
      </section>
      <section
        className="op-card"
        id="support-queue"
        aria-labelledby="support-heading"
      >
        <div className="op-card-head">
          <div>
            <h2 id="support-heading">Support queue</h2>
            <p className="op-subtitle">
              Latest 100 conversations, sorted by update.
            </p>
          </div>
          <span className="op-pill op-pill-open">
            {count(totals.openTickets)} open or waiting
          </span>
        </div>
        {tickets.length ? (
          <div className="op-table-wrap">
            <table className="op-table">
              <thead>
                <tr>
                  <th scope="col">Ticket</th>
                  <th scope="col">Store</th>
                  <th scope="col">Status</th>
                  <th scope="col">Priority</th>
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
                      <Link to={`/operator/shops/${ticket.shopId}`}>
                        {ticket.shop.name}
                      </Link>
                    </td>
                    <td>
                      <span className={`op-pill op-pill-${ticket.status}`}>
                        {label(ticket.status)}
                      </span>
                    </td>
                    <td>{label(ticket.priority)}</td>
                    <td>{dateTime(ticket.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="op-empty">
            <strong>No support conversations yet</strong>Merchant tickets will
            appear here with their store and priority.
          </div>
        )}
      </section>
      <section className="op-card" aria-labelledby="jobs-heading">
        <div className="op-card-head">
          <div>
            <h2 id="jobs-heading">Recent generation activity</h2>
            <p className="op-subtitle">Latest 30 requests across stores.</p>
          </div>
        </div>
        {recentJobs.length ? (
          <div className="op-table-wrap">
            <table className="op-table">
              <thead>
                <tr>
                  <th scope="col">Generation ID</th>
                  <th scope="col">Store</th>
                  <th scope="col">Style</th>
                  <th scope="col">Status</th>
                  <th scope="col">Created</th>
                </tr>
              </thead>
              <tbody>
                {recentJobs.map((job) => (
                  <tr key={job.id}>
                    <td>
                      <code>{job.id.slice(0, 8)}</code>
                    </td>
                    <td>
                      <Link to={`/operator/shops/${job.shopId}`}>
                        {job.shop.name}
                      </Link>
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
          <div className="op-empty">
            <strong>No generation activity yet</strong>Successful, failed, and
            reserved requests will appear here.
          </div>
        )}
      </section>
    </>
  );
}
