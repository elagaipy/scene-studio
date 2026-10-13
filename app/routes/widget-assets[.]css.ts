import { readFile } from "node:fs/promises";
export async function loader() {
  return new Response(
    await readFile("extensions/scene-stylist/assets/scene-stylist.css", "utf8"),
    { headers: { "Content-Type": "text/css", "Cache-Control": "no-cache" } },
  );
}
