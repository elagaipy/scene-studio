import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  recordWebhook,
  redactShop,
  webhookAlreadyHandled,
} from "../services/webhooks.server";
export async function action({ request }: ActionFunctionArgs) {
  const id = request.headers.get("X-Shopify-Webhook-Id"),
    { shop, topic } = await authenticate.webhook(request);
  if (await webhookAlreadyHandled(id))
    return new Response(null, { status: 200 });
  if (topic === "SHOP_REDACT") await redactShop(shop);
  else if (!["CUSTOMERS_DATA_REQUEST", "CUSTOMERS_REDACT"].includes(topic))
    return new Response("Unsupported compliance topic", { status: 400 });
  await recordWebhook(id, topic, shop);
  return new Response(null, { status: 200 });
}
