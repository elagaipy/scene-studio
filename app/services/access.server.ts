import { redirect } from "react-router";
import { ensureShop } from "./core.server";
import { isDemo } from "./config.server";
import prisma from "../db.server";
import { identityQuery } from "./catalog.server";
export { requireOperator } from "./security.server";

export async function requireMerchant(request: Request) {
  if (
    isDemo &&
    ["localhost", "127.0.0.1"].includes(new URL(request.url).hostname)
  ) {
    return {
      shop: await ensureShop("demo.myshopify.com", "Demo Home & Living"),
      admin: null,
      demo: true as boolean,
    };
  }
  if (isDemo) throw new Response("Local preview only", { status: 403 });
  const { authenticate } = await import("../shopify.server");
  const { session, admin } = await authenticate.admin(request);
  let shop = await ensureShop(session.shop);
  if (!shop.shopifyShopId || shop.status === "uninstalled") {
    const response = await admin.graphql(identityQuery);
    const body = (await response.json()) as {
      errors?: unknown[];
      data?: { shop: { id: string; name: string } };
    };
    if (
      !response.ok ||
      body.errors?.length ||
      !/^gid:\/\/shopify\/Shop\/\d+$/.test(body.data?.shop?.id || "")
    )
      throw new Response("Shop identity could not be verified", {
        status: 503,
      });
    shop = await prisma.shop.update({
      where: { id: shop.id },
      data: {
        shopifyShopId: body.data!.shop.id,
        name: body.data!.shop.name,
        ...(shop.status === "uninstalled"
          ? {
              status: "active",
              subscriptionStatus: "unknown",
              subscriptionSyncedAt: null,
              widgetEnabled: false,
            }
          : {}),
      },
    });
  }
  return { shop, admin, demo: false as boolean };
}
export async function requireStorefront(request: Request) {
  if (
    isDemo &&
    ["localhost", "127.0.0.1"].includes(new URL(request.url).hostname)
  ) {
    return {
      shop: await ensureShop("demo.myshopify.com", "Demo Home & Living"),
      admin: null,
      demo: true,
    };
  }
  if (isDemo) throw new Response("Local preview only", { status: 403 });
  const { authenticate } = await import("../shopify.server");
  const context = await authenticate.public.appProxy(request);
  if (!context.session || !context.admin)
    throw new Response("Store installation required", { status: 401 });
  const timestamp = Number(new URL(request.url).searchParams.get("timestamp"));
  if (
    !Number.isFinite(timestamp) ||
    Math.abs(Date.now() / 1000 - timestamp) > 300
  )
    throw new Response("Expired proxy request", { status: 401 });
  const shop = await prisma.shop.findUnique({
    where: { domain: context.session.shop },
  });
  if (!shop || shop.status !== "active")
    throw new Response("Styling is unavailable for this store", {
      status: 403,
    });
  return { shop, admin: context.admin, demo: false };
}
export async function loginRedirect() {
  throw redirect("/auth/login");
}
