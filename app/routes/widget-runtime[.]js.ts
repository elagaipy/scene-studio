import { readFile } from "node:fs/promises";

export async function loader() {
  return new Response(
    await readFile("extensions/scene-stylist/assets/scene-stylist-runtime.js", "utf8"),
    {
      headers: {
        "Content-Type": "text/javascript",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
