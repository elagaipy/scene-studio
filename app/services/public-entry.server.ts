import { redirect } from "react-router";

/**
 * Public entry routes only forward Shopify context to the authenticated app.
 * They never identify a merchant, create a session or initiate an installation.
 * authenticate.admin remains responsible for validating everything at /app.
 */
export function publicEntryResponse(
  request: Request,
  demo: boolean,
): Response | null {
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(
      "Open Scene Studio from Shopify admin or its App Store listing.",
      {
        status: 405,
        headers: {
          Allow: "GET, HEAD",
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
        },
      },
    );
  }

  const url = new URL(request.url);
  const localDemo = demo && ["localhost", "127.0.0.1"].includes(url.hostname);
  const hasShopifyContext =
    ["shop", "host", "id_token"].some((key) => url.searchParams.has(key)) ||
    request.headers.has("Authorization");

  if (localDemo || hasShopifyContext) {
    // Preserve the original query encoding/order for Shopify's signed context.
    // User-supplied return URLs never determine the redirect destination.
    return redirect(`/app${url.search}`, {
      headers: { "Cache-Control": "no-store" },
    });
  }
  return null;
}
