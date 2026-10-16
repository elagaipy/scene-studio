import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import {
  Outlet,
  useLoaderData,
  useLocation,
  useRouteError,
} from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";

import { requireMerchant } from "../services/access.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { demo } = await requireMerchant(request);

  // eslint-disable-next-line no-undef
  return { apiKey: process.env.SHOPIFY_API_KEY || "", demo };
};

const merchantLinks = [
  { href: "/app", label: "Overview", exact: true },
  { href: "/app/studio", label: "Preview studio" },
  { href: "/app/usage", label: "Image usage" },
  { href: "/app/plans", label: "Plans" },
  { href: "/app/settings", label: "Controls" },
  { href: "/app/support", label: "Support" },
];

function DemoSidebar() {
  const location = useLocation();

  return (
    <aside className="ss-sidebar" aria-label="Scene Studio navigation">
      <div className="ss-sidebar-brand">
        <span className="ss-sidebar-mark" aria-hidden="true">
          SS
        </span>
        <span>
          <strong>Scene Studio</strong>
          <small>Merchant workspace</small>
        </span>
      </div>

      <nav className="ss-sidebar-nav" aria-label="Merchant workspace">
        <span className="ss-sidebar-label">Workspace</span>
        {merchantLinks.map((link) => {
          const active = link.exact
            ? location.pathname === link.href
            : location.pathname.startsWith(link.href);
          return (
            <a
              href={link.href}
              key={link.href}
              className={active ? "is-active" : undefined}
              aria-current={active ? "page" : undefined}
            >
              {link.label}
            </a>
          );
        })}
      </nav>

      <div className="ss-sidebar-footer">
        <span className="ss-sidebar-label">Tools</span>
        <a href="/stylist">Shopper workspace</a>
        <a href="/operator">Operator console</a>
      </div>
    </aside>
  );
}

export default function App() {
  const { apiKey, demo } = useLoaderData<typeof loader>();

  const content = (
    <>
      {!demo && (
        <s-app-nav>
          <s-link href="/app" {...{ rel: "home" }}>
            Overview
          </s-link>
          <s-link href="/app/studio">Preview studio</s-link>
          <s-link href="/app/usage">Image usage</s-link>
          <s-link href="/app/plans">Plans</s-link>
          <s-link href="/app/settings">Controls</s-link>
          <s-link href="/app/support">Support</s-link>
        </s-app-nav>
      )}
      {demo && (
        <div className="ss-app-shell">
          <DemoSidebar />
          <main className="ss-app-main">
            <div className="ss-demo-strip" role="status">
              Local demo · sample data · no charges
            </div>
            <Outlet />
          </main>
        </div>
      )}
      {!demo ? <Outlet /> : null}
    </>
  );
  return demo ? (
    <>
      <script src="https://cdn.shopify.com/shopifycloud/polaris.js" />
      {content}
    </>
  ) : (
    <AppProvider apiKey={apiKey}>{content}</AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
