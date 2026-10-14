import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import { SceneStudioLanding } from "../../components/scene-studio-landing";
import { appStoreListingUrl } from "../../services/branding.server";
import { isDemo } from "../../services/config.server";
import { publicEntryResponse } from "../../services/public-entry.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const response = publicEntryResponse(request, isDemo);
  if (response) throw response;
  return { listingUrl: appStoreListingUrl(process.env.SHOPIFY_APP_STORE_URL) };
};

export const meta: MetaFunction = () => [
  { title: "Scene Studio — Visual shopping for Shopify" },
  {
    name: "description",
    content:
      "Help shoppers explore your catalog products in their own space with illustrative AI previews. Scene Studio brings visual shopping and clear usage controls to Shopify.",
  },
  { property: "og:title", content: "Scene Studio — Let shoppers picture it." },
  {
    property: "og:description",
    content:
      "Your products. Their point of view. Explore a more personal visual shopping experience for Shopify.",
  },
  { property: "og:type", content: "website" },
  { name: "twitter:card", content: "summary" },
];

export default function App() {
  const { listingUrl } = useLoaderData<typeof loader>();
  return <SceneStudioLanding listingUrl={listingUrl} />;
}
