import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { NavMenu } from "@shopify/app-bridge-react";

import { requireMerchant } from "../services/access.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { demo } = await requireMerchant(request);

  // eslint-disable-next-line no-undef
  return { apiKey: process.env.SHOPIFY_API_KEY || "", demo };
};

export default function App() {
  const { apiKey, demo } = useLoaderData<typeof loader>();

  const content = (
    <>
      {!demo && (
        <NavMenu>
          <a href="/app" rel="home">
            Overview
          </a>
          <a href="/app/studio">Preview studio</a>
          <a href="/app/usage">Image usage</a>
          <a href="/app/plans">Plans</a>
          <a href="/app/settings">Controls</a>
          <a href="/app/support">Support</a>
        </NavMenu>
      )}
      {demo && (
        <nav
          aria-label="Local preview"
          style={{
            padding: "12px 24px",
            background: "#f4f4f4",
            display: "flex",
            gap: 18,
            flexWrap: "wrap",
          }}
        >
          <strong>Local demo · sample data</strong>
          <a href="/app">Merchant</a>
          <a href="/app/studio">Studio</a>
          <a href="/app/usage">Usage</a>
          <a href="/app/plans">Plans</a>
          <a href="/app/settings">Controls</a>
          <a href="/app/support">Support</a>
          <a href="/stylist">Shopper workspace</a>
          <a href="/operator">Operator</a>
        </nav>
      )}
      <Outlet />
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
