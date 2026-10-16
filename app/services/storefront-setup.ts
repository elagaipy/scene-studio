import type { ShopifyGlobal } from "@shopify/app-bridge-types";

type AppExtensions = Awaited<ReturnType<ShopifyGlobal["app"]["extensions"]>>;
type ThemeBlock = Extract<
  AppExtensions[number]["activations"][number],
  { handle: string }
>;
export type PublishedBlockStatus =
  "active" | "not-added" | "unavailable" | "unknown";

// App Bridge returns theme activations from the published theme only.
// Match our block rather than treating an unrelated extension as installed.
export function publishedBlockStatus(
  extensions: AppExtensions,
): PublishedBlockStatus {
  const blocks = extensions
    .filter((extension) => extension.type === "theme_app_extension")
    .flatMap((extension) => extension.activations)
    .filter(
      (block): block is ThemeBlock =>
        "handle" in block && block.handle === "scene-stylist",
    );
  if (!blocks.length) return "not-added";
  if (
    blocks.some(
      (block) =>
        "status" in block &&
        block.status === "active" &&
        block.activations.length > 0,
    )
  )
    return "active";
  if (
    blocks.some((block) => "status" in block && block.status === "unavailable")
  )
    return "unavailable";
  if (
    blocks.every((block) => "status" in block && block.status === "available")
  )
    return "not-added";
  return "unknown";
}
