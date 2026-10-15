import { Form, Link, useLoaderData, useNavigation } from "react-router";
import type { LoaderFunctionArgs } from "react-router";
import { requireOperator } from "../services/access.server";
import { getOperatorDashboard } from "../services/core.server";
import { getPlan } from "../domain/plans";
import { count, dateTime, label, money } from "../components/dashboard-ui";
import {
  OperatorEmpty,
  OperatorIcon,
  OperatorMetric,
} from "../components/operator-ui";

export const meta = () => [{ title: "Overview · Scene Studio Admin" }];

export async function loader({ request }: LoaderFunctionArgs) {
  await requireOperator(request);
  const query = new URL(request.url).searchParams.get("q")?.slice(0, 150) || "";
  return { ...(await getOperatorDashboard(query)), query };
}
export default function OperatorOverview() {
  const { totals, shops, tickets, recentJobs, query } =
    useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const searching =
    navigation.state !== "idle" &&
    navigation.formMethod?.toLowerCase() === "get";
  return (
    <>
      <div className="op-page-head op-overview-head">
        <div>
          <p className="op-eyebrow">Your business at a glance</p>
          <h1>Workspace overview</h1>
          <p className="op-subtitle">
            Every merchant, image, and conversation. One place to stay in
            control.
          </p>
        </div>
        <span className="op-scope-label">
          <OperatorIcon name="clock" /> All time · All accounts
        </span>
      </div>
      <div className="op-metrics" aria-label="Business totals">
        <OperatorMetric
          icon="stores"
          title="Merchant accounts"
          value={count(totals.shops)}
          detail={`${count(totals.activeShops)} with active access`}
          featured
        />
        <OperatorMetric
          icon="images"
          title="Images generated"
          value={count(totals.generated)}
          detail={`${count(totals.reserved)} reserved for generation`}
        />
        <OperatorMetric
          icon="wallet"
          title="Estimated extra usage"
          value={money(totals.estimatedCents)}
          detail="All periods · Excludes plan fees"
        />
        <OperatorMetric
          icon="support"
          title="Open support tickets"
          value={count(totals.openTickets)}
          detail="Open or waiting for a response"
        />
      </div>
      <div className="op-quick-links" aria-label="Quick navigation">
        <a href="#merchants">
          <span>
            <OperatorIcon name="stores" />
            <strong>Manage merchants</strong>
            <span>Accounts & subscriptions</span>
          </span>
          <OperatorIcon name="arrow" />
        </a>
        <a href="#support-queue">
          <span>
            <OperatorIcon name="support" />
            <strong>Support inbox</strong>
            <span>{count(totals.openTickets)} open or waiting</span>
          </span>
          <OperatorIcon name="arrow" />
        </a>
      </div>
      <section
        className="op-card"
        id="merchants"
        aria-labelledby="stores-heading"
      >
        <div className="op-card-head">
          <div>
            <h2 id="stores-heading">Merchants & subscriptions</h2>
            <p className="op-subtitle">
              Search accounts, review their plans, and manage generation access.
            </p>
          </div>
          <span className="op-section-count">
            {count(shops.length)} {query ? "matching" : "latest"} accounts · Up
            to 200
          </span>
        </div>
        <div className="op-card-body op-search-body">
          <Form
            method="get"
            action="/operator#merchants"
            className="op-toolbar"
            role="search"
            aria-label="Find a merchant"
          >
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
            <button className="op-button" type="submit" disabled={searching}>
              <OperatorIcon name="search" />
              {searching ? "Searching..." : "Search merchants"}
            </button>
            {query ? (
              <Link
                className="op-button op-button-quiet"
                to="/operator#merchants"
              >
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
                  <th scope="col">Merchant</th>
                  <th scope="col">Subscription</th>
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
                      <div className="op-store-cell">
                        <span className="op-store-avatar" aria-hidden="true">
                          {shop.name.slice(0, 1).toUpperCase()}
                        </span>
                        <span>
                          <Link to={`/operator/shops/${shop.id}`}>
                            <strong>{shop.name}</strong>
                          </Link>
                          <span className="op-domain">{shop.domain}</span>
                        </span>
                      </div>
                    </td>
                    <td>
                      {shop.activeCustomPlanAssignment?.name ??
                        getPlan(shop.planKey).name}
                      <span className="op-domain">
                        {shop.activeCustomPlanAssignment
                          ? "Free custom allowance"
                          : label(shop.subscriptionStatus)}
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
          <OperatorEmpty
            icon="stores"
            title={
              query
                ? "No merchants match this search"
                : "Your first merchant starts here"
            }
          >
            {query
              ? "Try a store name or a shorter domain."
              : "Merchant accounts will appear here when they install Scene Studio."}
          </OperatorEmpty>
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
          <OperatorEmpty icon="support" title="No support conversations yet">
            Merchant questions will appear here, ready for your reply.
          </OperatorEmpty>
        )}
      </section>
      <section
        className="op-card"
        id="image-usage"
        aria-labelledby="jobs-heading"
      >
        <div className="op-card-head">
          <div>
            <h2 id="jobs-heading">Image usage & activity</h2>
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
          <OperatorEmpty icon="images" title="Ready for the first image">
            Generation requests and their status will appear here as merchants
            use Scene Studio.
          </OperatorEmpty>
        )}
      </section>
    </>
  );
}
