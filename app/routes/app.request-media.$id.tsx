import type { LoaderFunctionArgs } from "react-router";
import { requireMerchant } from "../services/access.server";
import { merchantRequestMedia } from "../services/merchant-requests.server";

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { shop } = await requireMerchant(request);
  return merchantRequestMedia(
    shop.id,
    params.id,
    new URL(request.url).searchParams.get("kind"),
  );
}
