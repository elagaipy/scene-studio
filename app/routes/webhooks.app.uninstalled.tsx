import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  recordWebhook,
  uninstallShop,
  webhookAlreadyHandled,
} from "../services/webhooks.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const id = request.headers.get("X-Shopify-Webhook-Id");
  const { shop, topic } = await authenticate.webhook(request);
  if (topic !== "APP_UNINSTALLED")
    return new Response("Unexpected webhook topic", { status: 400 });
  if (await webhookAlreadyHandled(id)) return new Response();
  await uninstallShop(shop);
  await recordWebhook(id, topic, shop);
  return new Response(null, { status: 200 });
};
