import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { ShopifyEntryPage } from "../../components/shopify-entry-page";
import { appStoreListingUrl } from "../../services/branding.server";
import { isDemo } from "../../services/config.server";
import { publicEntryResponse } from "../../services/public-entry.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const response = publicEntryResponse(request, isDemo);
  if (response) throw response;
  return { listingUrl: appStoreListingUrl(process.env.SHOPIFY_APP_STORE_URL) };
};

export default function App() {
  const { listingUrl } = useLoaderData<typeof loader>();
  return <ShopifyEntryPage listingUrl={listingUrl} />;
}
