import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, session, topic, shop } = await authenticate.webhook(request);
  if (topic !== "APP_SCOPES_UPDATE")
    return new Response("Unexpected webhook topic", { status: 400 });

  const current = payload.current as string[];
  if (session) {
    await db.session.updateMany({
      where: {
        shop,
      },
      data: {
        scope: Array.isArray(current) ? current.join(",") : "",
      },
    });
  }
  return new Response();
};
