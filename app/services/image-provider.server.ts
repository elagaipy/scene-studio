import { isDemo } from "./config.server";
import sharp from "sharp";
import {
  isAIProvider,
  isAIPreset,
  isAllowedAIModel,
  qualityForPreset,
} from "../domain/ai-provider-settings";
import {
  resolveImageProviderConfig,
  type ResolvedImageProviderConfig,
} from "./ai-provider-settings.server";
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
  aiProvider?: string;
  aiConfigVersion?: number;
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
  configuration?: ResolvedImageProviderConfig,
): Promise<{ bytes: Buffer; extension: "png" | "svg" }> {
  if (isDemo)
    return {
      bytes: Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><rect width="1024" height="1024" fill="#e9e3d8"/><path d="M0 560L1024 510V1024H0Z" fill="#cec5b4"/><ellipse cx="510" cy="660" rx="420" ry="180" fill="#ae8964"/><ellipse cx="510" cy="635" rx="410" ry="155" fill="#ddd0b8"/><ellipse cx="380" cy="635" rx="112" ry="60" fill="#faf7ec" stroke="#b7ae99" stroke-width="6"/><ellipse cx="635" cy="655" rx="100" ry="55" fill="#faf7ec" stroke="#b7ae99" stroke-width="6"/><path d="M492 340Q440 370 466 470L486 535H554L574 470Q600 370 548 340Z" fill="#f4efe3"/><path d="M520 360V220M520 300L470 250M520 280L568 230" stroke="#5d7656" stroke-width="10"/><circle cx="470" cy="245" r="28" fill="#c8a698"/><circle cx="568" cy="224" r="24" fill="#d9bba5"/><text x="512" y="890" text-anchor="middle" font-family="sans-serif" font-size="30" fill="#514a3d">SAMPLE PREVIEW · NO AI REQUEST</text></svg>`,
      ),
      extension: "svg",
    };
  let config: ResolvedImageProviderConfig;
  try {
    config = Object.freeze({
      ...(configuration ?? (await resolveImageProviderConfig())),
    });
  } catch {
    throw new ProviderError(
      "Image generation is not configured. Please contact support.",
      false,
    );
  }
  if (
    !isAIProvider(config.provider) ||
    !isAIPreset(config.preset) ||
    !isAllowedAIModel(config.provider, config.model) ||
    config.quality !== qualityForPreset(config.preset) ||
    !config.apiKey
  ) {
    throw new ProviderError(
      "Image generation is not configured. Please contact support.",
      false,
    );
  }
  let input: GenerationInput;
  try {
    input = JSON.parse(job.inputJson);
    if (
      !input ||
      typeof input !== "object" ||
      (input.products !== undefined && !Array.isArray(input.products)) ||
      (input.products?.length ?? 0) > 6
    )
      throw new Error();
  } catch {
    throw new ProviderError(
      "Preview details could not be read. Please create a new preview.",
      false,
    );
  }
  if (
    (input.aiProvider !== undefined && input.aiProvider !== config.provider) ||
    (input.aiConfigVersion !== undefined &&
      input.aiConfigVersion !== config.version) ||
    // Historical photo consent named OpenAI. Incomplete legacy markers cannot
    // authorize sharing that upload with another image processor.
    (job.sourceKey &&
      config.provider !== "openai" &&
      (input.aiProvider === undefined || input.aiConfigVersion === undefined))
  ) {
    throw new ProviderError(
      "AI settings changed before this preview started. Please create a new preview.",
      false,
    );
  }
  // Validate every destination before even starting a reference download. No
  // operator or shopper can supply an API base URL, redirect, or credential URL.
  const urls = (input.products ?? []).map((reference) => {
    try {
      const url = new URL(reference.imageUrl);
      if (
        url.protocol !== "https:" ||
        url.hostname !== "cdn.shopify.com" ||
        url.port ||
        url.username ||
        url.password
      )
        throw new Error();
      return url;
    } catch {
      throw new ProviderError("Product image host was not allowed.", false);
    }
  });
  const references: Buffer[] = [];
  if (job.sourceKey) {
    try {
      references.push(await normalizePhoto(await readPrivate(job.sourceKey)));
    } catch {
      throw new ProviderError(
        "The uploaded photo is no longer available. Please upload it again.",
        false,
      );
    }
  }
  const downloaded = new Array<Buffer>(urls.length);
  let next = 0;
  // Two bounded workers preserve catalog order while avoiding six sequential
  // CDN round trips. All workers settle before any provider request can begin.
  const workers = await Promise.allSettled(
    Array.from({ length: Math.min(2, urls.length) }, async () => {
      while (next < urls.length) {
        const index = next++;
        try {
          const response = await fetcher(urls[index], {
            redirect: "error",
            signal: AbortSignal.timeout(20_000),
          });
          if (!response.ok) {
            await response.body?.cancel();
            throw new Error();
          }
          const bytes = await boundedBody(
            new Request("https://image.local", {
              method: "POST",
              headers: {
                "Content-Length": response.headers.get("Content-Length") || "0",
              },
              body: response.body,
              duplex: "half",
            } as RequestInit),
            6 * 1024 * 1024,
          );
          downloaded[index] = await normalizePhoto(bytes);
        } catch {
          throw new ProviderError(
            "Product reference could not be loaded.",
            false,
          );
        }
      }
    }),
  );
  if (workers.some((result) => result.status === "rejected"))
    throw new ProviderError("Product reference could not be loaded.", false);
  references.push(...downloaded);
  const prompt = buildScenePrompt(job.prompt, job.style, {
    ...input,
    hasTablePhoto: !!job.sourceKey,
  });
  const response =
    config.provider === "openai"
      ? await requestOpenAI(
          config,
          prompt,
          references,
          !!job.sourceKey,
          fetcher,
        )
      : await requestGemini(config, prompt, references, fetcher);
  const result = await readProviderJSON(
    response,
    config.provider === "openai" ? 16 * 1024 * 1024 : 32 * 1024 * 1024,
  );
  let data: unknown;
  if (config.provider === "openai") {
    data =
      result && Array.isArray(result.data) && result.data.length === 1
        ? result.data[0]?.b64_json
        : undefined;
  } else {
    if (
      result?.promptFeedback?.blockReason ||
      (result?.candidates?.[0]?.finishReason !== undefined &&
        result.candidates[0].finishReason !== "STOP")
    )
      throw unknownOutput();
    const parts =
      result &&
      Array.isArray(result.candidates) &&
      result.candidates.length === 1 &&
      result.candidates[0]?.content?.parts;
    const images = Array.isArray(parts)
      ? parts.filter(
          (part: {
            thought?: boolean;
            inlineData?: { mimeType?: string; data?: unknown };
          }) => part?.thought !== true && part?.inlineData,
        )
      : [];
    if (
      images.length === 1 &&
      ["image/png", "image/jpeg", "image/webp"].includes(
        images[0].inlineData?.mimeType,
      )
    )
      data = images[0].inlineData.data;
  }
  if (
    typeof data !== "string" ||
    !data ||
    data.length > Math.ceil((20 * 1024 * 1024) / 3) * 4 ||
    data.length % 4 === 1 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(data)
  )
    throw unknownOutput();
  const bytes = Buffer.from(data, "base64");
  if (bytes.toString("base64").replace(/=+$/, "") !== data.replace(/=+$/, ""))
    throw unknownOutput();
  try {
    return { bytes: await normalizeOutput(bytes), extension: "png" };
  } catch {
    throw new ProviderError(
      "Provider output could not be delivered. Support will review this request.",
      true,
    );
  }
}

const unknownOutput = () =>
  new ProviderError(
    "Provider output could not be confirmed. Support will review this request.",
    true,
  );

async function normalizeOutput(bytes: Buffer): Promise<Buffer> {
  if (bytes.length > 20 * 1024 * 1024) throw unknownOutput();
  const pipeline = sharp(bytes, {
    limitInputPixels: 20_000_000,
    failOn: "error",
  });
  const metadata = await pipeline.metadata();
  if (
    !["png", "jpeg", "webp"].includes(metadata.format || "") ||
    (metadata.pages || 1) !== 1 ||
    (metadata.width ?? 0) > 4096 ||
    (metadata.height ?? 0) > 4096
  )
    throw unknownOutput();
  const output = await pipeline.rotate().png().toBuffer();
  if (output.length > 20 * 1024 * 1024) throw unknownOutput();
  return output;
}

async function sendProvider(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetcher(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new ProviderError(
      "Generation outcome is unknown. Support will review it; it will not be retried automatically.",
      true,
    );
  }
  if (!response.ok) {
    if (response.status >= 500) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderError(
        "Provider outcome is unknown. Support will review it.",
        true,
      );
    }
    const category = await readDeclineCategory(response);
    throw new ProviderError(declineMessage(response.status, category), false);
  }
  return response;
}

type DeclineCategory =
  | "credentials"
  | "access"
  | "network_access"
  | "quota"
  | "rate"
  | "limit"
  | "model"
  | "request"
  | "policy";

// Only known machine codes may influence the persisted error. Provider messages
// can contain credentials, prompts, or account details and must never escape.
// The broad invalid_request_error type also appears on authentication failures;
// leave it to the HTTP fallback instead of hiding a more informative status.
const declineCodes = new Map<string, DeclineCategory>([
  ["invalid_api_key", "credentials"],
  ["ip_not_authorized", "network_access"],
  ["UNAUTHENTICATED", "credentials"],
  ["permission_denied", "access"],
  ["PERMISSION_DENIED", "access"],
  ["insufficient_quota", "quota"],
  ["billing_hard_limit_reached", "quota"],
  ["billing_not_active", "quota"],
  ["credit_balance_exhausted", "quota"],
  ["organization_spend_limit_exceeded", "quota"],
  ["project_spend_limit_exceeded", "quota"],
  ["organization_usage_limit_exceeded", "quota"],
  ["rate_limit_exceeded", "rate"],
  ["rate_limit_error", "rate"],
  ["slow_down", "rate"],
  ["RESOURCE_EXHAUSTED", "limit"],
  ["model_not_found", "model"],
  ["NOT_FOUND", "model"],
  ["unsupported_parameter", "request"],
  ["INVALID_ARGUMENT", "request"],
  ["content_policy_violation", "policy"],
  ["moderation_blocked", "policy"],
]);

async function readDeclineCategory(
  response: Response,
): Promise<DeclineCategory | undefined> {
  const maximum = 16 * 1024;
  if (
    response.status < 400 ||
    !response.body ||
    Number(response.headers.get("Content-Length")) > maximum
  ) {
    void response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = response.body.getReader();
  } catch {
    return undefined;
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(
      () => reject(new Error("Diagnostic read timeout")),
      2000,
    );
  });
  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), deadline]);
      if (done) break;
      length += value.byteLength;
      if (length > maximum) return undefined;
      chunks.push(value);
    }
    const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const error = result?.error;
    if (!error || typeof error !== "object" || Array.isArray(error))
      return undefined;
    for (const code of [error.code, error.status, error.type]) {
      if (typeof code !== "string") continue;
      const category = declineCodes.get(code);
      if (category) return category;
    }
  } catch {
    // Body failure must not turn a definite rejection into an uncertain charge.
  } finally {
    clearTimeout(timeout);
    // Cancellation must not extend the deadline if a stream does not settle.
    void reader.cancel().catch(() => undefined);
    try {
      reader.releaseLock();
    } catch {
      // A broken/locked stream must still preserve the HTTP rejection category.
    }
  }
  return undefined;
}

function declineMessage(status: number, category?: DeclineCategory) {
  const resolved =
    category ??
    (status === 401
      ? "credentials"
      : status === 403
        ? "access"
        : status === 404
          ? "model"
          : status === 402
            ? "quota"
            : status === 429
              ? "limit"
              : [400, 413, 422].includes(status)
                ? "request"
                : undefined);
  const messages: Record<DeclineCategory, string> = {
    credentials:
      "Image provider credentials were rejected. Check the saved API key.",
    access:
      "Image provider access was denied. Check account permissions and model access.",
    network_access:
      "Image provider blocked this server address. Check the provider account IP allowlist.",
    quota:
      "Image provider billing or quota is unavailable. Check the provider account balance and spending limits.",
    rate: "Image provider rate limit was reached. Please try again later.",
    limit:
      "Image provider usage limit was reached. Check account quota and rate limits.",
    model:
      "The configured image model or endpoint was not found. Check model availability and access.",
    request:
      "The image provider rejected the request settings. Support must check the image configuration.",
    policy:
      "The image provider declined this request under its content policy. Try a different prompt or image.",
  };
  const message = resolved
    ? messages[resolved]
    : "Image generation was declined or unavailable.";
  return `${message} (HTTP ${status}.) No image usage was charged.`;
}

async function readProviderJSON(response: Response, maximum: number) {
  try {
    const bytes = await boundedBody(
      new Request("https://provider-output.local", {
        method: "POST",
        headers: {
          "Content-Length": response.headers.get("Content-Length") || "0",
        },
        body: response.body,
        duplex: "half",
      } as RequestInit),
      maximum,
    );
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    throw unknownOutput();
  }
}
async function requestOpenAI(
  config: ResolvedImageProviderConfig,
  prompt: string,
  references: readonly Buffer[],
  hasSource: boolean,
  fetcher: typeof fetch,
) {
  const fields = {
    model: config.model,
    prompt,
    n: 1,
    size: "1024x1024",
    quality: config.quality,
    output_format: config.preset === "fast" ? "jpeg" : "png",
  };
  if (!references.length)
    return sendProvider(
      "https://api.openai.com/v1/images/generations",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(fields),
      },
      fetcher,
    );
  const form = new FormData();
  for (const [key, value] of Object.entries(fields))
    form.set(key, String(value));
  references.forEach((bytes, index) =>
    form.append(
      "image[]",
      new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      hasSource && index === 0 ? "table.png" : `product-${index}.png`,
    ),
  );
  return sendProvider(
    "https://api.openai.com/v1/images/edits",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: form,
    },
    fetcher,
  );
}
async function requestGemini(
  config: ResolvedImageProviderConfig,
  prompt: string,
  references: readonly Buffer[],
  fetcher: typeof fetch,
) {
  const body = JSON.stringify({
    contents: [
      {
        role: "user",
        parts: [
          { text: prompt + " Return exactly one final image." },
          ...references.map((bytes) => ({
            inlineData: {
              mimeType: "image/png",
              data: bytes.toString("base64"),
            },
          })),
        ],
      },
    ],
    generationConfig: {
      candidateCount: 1,
      responseModalities: ["IMAGE"],
      imageConfig: {
        aspectRatio: "1:1",
        imageSize:
          config.preset === "fast"
            ? "1K"
            : config.preset === "balanced"
              ? "2K"
              : "4K",
      },
      ...(config.model === "gemini-3-pro-image"
        ? {}
        : {
            thinkingConfig: {
              thinkingLevel: "MINIMAL",
              includeThoughts: false,
            },
          }),
    },
  });
  // Google documents a 20MB total inline request limit, including base64 and
  // text. Reject it locally, before a billable request, rather than truncate.
  if (Buffer.byteLength(body, "utf8") >= 20_000_000)
    throw new ProviderError(
      "These reference images are too large for this provider. Select fewer products or upload a smaller photo.",
      false,
    );
  return sendProvider(
    `https://generativelanguage.googleapis.com/v1/models/${encodeURIComponent(config.model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": config.apiKey,
        "Content-Type": "application/json",
      },
      body,
    },
    fetcher,
  );
}
