import { Link, Outlet, useLoaderData } from "react-router";
import type { LoaderFunctionArgs } from "react-router";
import { requireOperator } from "../services/access.server";
import { dashboardLinks, OperatorLogout } from "../components/dashboard-ui";

export const links = dashboardLinks;
export async function loader({ request }: LoaderFunctionArgs) {
  return requireOperator(request);
}
export default function OperatorLayout() {
  const { demo, actor } = useLoaderData<typeof loader>();
  return (
    <div className="op-shell">
      <a className="op-skip" href="#operator-main">
        Skip to content
      </a>
      <header className="op-header">
        <Link className="op-brand" to="/operator">
          <span className="op-mark" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            >
              <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
              <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
            </svg>
          </span>
          <span>
            Scene Studio <span className="op-domain">Operator console</span>
          </span>
        </Link>
        <div className="op-header-actions">
          <span>
            {demo ? "Local preview · Sample data" : `Signed in as ${actor}`}
          </span>
          {demo ? (
            <Link className="op-button op-button-quiet" to="/app">
              Merchant preview
            </Link>
          ) : (
            <OperatorLogout />
          )}
        </div>
      </header>
      <main className="op-main" id="operator-main">
        {demo ? (
          <p className="op-notice" role="status">
            Local preview only. Plan prices are draft proposals, generations are
            simulated, and no payment is collected.
          </p>
        ) : null}
        <Outlet />
      </main>
    </div>
  );
}
