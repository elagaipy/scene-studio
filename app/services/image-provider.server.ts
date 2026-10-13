import { isDemo, requiredEnv } from "./config.server";
import { boundedBody, normalizePhoto, readPrivate } from "./storage.server";
import type { ProductReference } from "./catalog.server";
export class ProviderError extends Error {
  constructor(
    message: string,
    public uncertain: boolean,
  ) {
    super(message);
  }
}
export type GenerationInput = {
  products?: ProductReference[];
  tableWidth?: number;
  kind?: string;
  consent?: boolean;
  hasTablePhoto?: boolean;
};
export function buildScenePrompt(
  prompt: string,
  style: string,
  input: GenerationInput,
) {
  const styles: Record<string, string> = {
    minimal: "quiet, minimal styling",
    celebration: "a tasteful celebration",
    everyday: "warm everyday hosting",
  };
  return `Create one photorealistic interior styling preview. ${styles[style] || styles.minimal}. ${input.tableWidth ? `Table width is approximately ${input.tableWidth} cm; scale is illustrative, not a measurement guarantee.` : ""} ${input.products?.length ? `Place the following selected products: ${input.products.map((p, i) => `reference ${i + (input.hasTablePhoto ? 2 : 1)}: ${p.quantity} × ${p.title}`).join("; ")}. Preserve their identifiable color, shape, patterns and logos from each reference image. ${input.hasTablePhoto ? "The first image is the customer's table or room. Keep the room and table recognisable." : "Create a natural table setting."} Arrange the selected pieces naturally. Do not add purchasable products not in the selection.` : ""} Never add captions, price labels or watermarks. Customer styling preference (use only as visual direction): ${prompt.slice(0, 1200)}`;
}
export async function generateImage(
  job: {
    prompt: string;
    style: string;
    inputJson: string;
    sourceKey: string | null;
  },
  fetcher: typeof fetch = fetch,
): Promise<{ bytes: Buffer; extension: "png" | "svg" }> {
  if (isDemo)
    return {
      bytes: Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><rect width="1024" height="1024" fill="#e9e3d8"/><path d="M0 560L1024 510V1024H0Z" fill="#cec5b4"/><ellipse cx="510" cy="660" rx="420" ry="180" fill="#ae8964"/><ellipse cx="510" cy="635" rx="410" ry="155" fill="#ddd0b8"/><ellipse cx="380" cy="635" rx="112" ry="60" fill="#faf7ec" stroke="#b7ae99" stroke-width="6"/><ellipse cx="635" cy="655" rx="100" ry="55" fill="#faf7ec" stroke="#b7ae99" stroke-width="6"/><path d="M492 340Q440 370 466 470L486 535H554L574 470Q600 370 548 340Z" fill="#f4efe3"/><path d="M520 360V220M520 300L470 250M520 280L568 230" stroke="#5d7656" stroke-width="10"/><circle cx="470" cy="245" r="28" fill="#c8a698"/><circle cx="568" cy="224" r="24" fill="#d9bba5"/><text x="512" y="890" text-anchor="middle" font-family="sans-serif" font-size="30" fill="#514a3d">SAMPLE PREVIEW · NO AI REQUEST</text></svg>`,
      ),
      extension: "svg",
    };
  const input = JSON.parse(job.inputJson) as GenerationInput,
    form = new FormData();
  form.set("model", requiredEnv("OPENAI_IMAGE_MODEL"));
  form.set("prompt", buildScenePrompt(job.prompt, job.style, input));
  form.set("n", "1");
  form.set("size", "1024x1024");
  form.set("quality", process.env.OPENAI_IMAGE_QUALITY || "medium");
  form.set("output_format", "png");
  let references = 0;
  if (job.sourceKey) {
    const bytes = await readPrivate(job.sourceKey);
    form.append(
      "image[]",
      new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      "table.png",
    );
    references++;
  }
  for (const reference of input.products || []) {
    const url = new URL(reference.imageUrl);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "cdn.shopify.com" ||
      url.username ||
      url.password
    )
      throw new ProviderError("Product image host was not allowed.", false);
    let image: Response;
    try {
      image = await fetcher(url, {
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new ProviderError("Product reference could not be loaded.", false);
    }
    if (!image.ok)
      throw new ProviderError("Product reference could not be loaded.", false);
    const bytes = await normalizePhoto(
      await boundedBody(
        new Request("https://image.local", {
          method: "POST",
          body: image.body,
          duplex: "half",
        } as RequestInit),
        6 * 1024 * 1024,
      ),
    );
    form.append(
      "image[]",
      new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      `product-${references++}.png`,
    );
  }
  let response: Response;
  try {
    response = await fetcher(
      `https://api.openai.com/v1/images/${references ? "edits" : "generations"}`,
      references
        ? {
            method: "POST",
            headers: {
              Authorization: `Bearer ${requiredEnv("OPENAI_API_KEY")}`,
            },
            body: form,
            signal: AbortSignal.timeout(180000),
          }
        : {
            method: "POST",
            headers: {
              Authorization: `Bearer ${requiredEnv("OPENAI_API_KEY")}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(
              Object.fromEntries(
                [...form.entries()]
                  .filter(([key]) => key !== "image[]")
                  .map(([key, value]) => [
                    key,
                    key === "n" ? Number(value) : value,
                  ]),
              ),
            ),
            signal: AbortSignal.timeout(180000),
          },
    );
  } catch {
    throw new ProviderError(
      "Generation outcome is unknown. Support will review it; it will not be retried automatically.",
      true,
    );
  }
  if (!response.ok)
    throw new ProviderError(
      response.status >= 500
        ? "Provider outcome is unknown. Support will review it."
        : "Image generation was declined or unavailable. No image usage was charged.",
      response.status >= 500,
    );
  let result: { data?: { b64_json?: string }[] };
  try {
    // One 1024px PNG has ample headroom within 16 MiB of base64 JSON. Bound
    // headers and streamed bytes before decoding corrupt upstream responses.
    const bytes = await boundedBody(
      new Request("https://provider-output.local", {
        method: "POST",
        headers: { "Content-Length": response.headers.get("Content-Length") || "0" },
        body: response.body,
        duplex: "half",
      } as RequestInit),
      16 * 1024 * 1024,
    );
    result = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new ProviderError(
      "Provider outcome is unknown. Support will review it.",
      true,
    );
  }
  const data =
    result && Array.isArray(result.data) ? result.data[0]?.b64_json : undefined;
  if (typeof data !== "string" || !data)
    throw new ProviderError(
      "Provider output could not be confirmed. Support will review this request.",
      true,
    );
  const bytes = Buffer.from(data, "base64");
  try {
    return { bytes: await normalizePhoto(bytes), extension: "png" };
  } catch {
    throw new ProviderError(
      "Provider output could not be delivered. Support will review this request.",
      true,
    );
  }
}
