import prisma from "../db.server";
import { readPrivate } from "./storage.server";

const idPattern = /^[a-f0-9-]{36}$/i;
const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};
export const merchantRequestHeaders = privateHeaders;

function missing(): never {
  throw new Response("Request not found", {
    status: 404,
    headers: privateHeaders,
  });
}

function requestInput(inputJson: string) {
  try {
    const value: unknown = JSON.parse(inputJson);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function text(value: unknown, max = 4000) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

export async function listMerchantRequests(
  shopId: string,
  after?: string | null,
) {
  if (after) {
    if (!idPattern.test(after)) missing();
    const cursor = await prisma.generationJob.findFirst({
      where: { id: after, shopId },
      select: { id: true },
    });
    if (!cursor) missing();
  }
  const jobs = await prisma.generationJob.findMany({
    where: { shopId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    take: 51,
    select: { id: true, status: true, createdAt: true, expiresAt: true },
  });
  return {
    jobs: jobs.slice(0, 50),
    nextCursor: jobs.length > 50 ? jobs[49].id : null,
  };
}

export async function getMerchantRequest(
  shopId: string,
  id: string | undefined,
  now = new Date(),
) {
  if (!id || !idPattern.test(id)) missing();
  const job = await prisma.generationJob.findFirst({
    where: { id, shopId },
    select: {
      id: true,
      status: true,
      createdAt: true,
      expiresAt: true,
      prompt: true,
      style: true,
      inputJson: true,
      sourceKey: true,
      outputKey: true,
    },
  });
  if (!job) missing();
  const retained =
    !!job.expiresAt &&
    job.expiresAt > now &&
    !["[expired]", "[deleted]"].includes(job.prompt);
  const input = retained ? requestInput(job.inputJson) : {};
  const products = Array.isArray(input.products)
    ? input.products
        .flatMap((raw) => {
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
          const product = raw as Record<string, unknown>;
          if (
            typeof product.quantity !== "number" ||
            !Number.isInteger(product.quantity) ||
            product.quantity < 1 ||
            product.quantity > 6
          )
            return [];
          const variantId = text(product.variantId, 100);
          if (!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(variantId))
            return [];
          return [
            {
              variantId,
              title: text(product.title, 500),
              quantity: product.quantity,
            },
          ];
        })
        .slice(0, 6)
    : [];
  return {
    id: job.id,
    status: job.status,
    createdAt: job.createdAt,
    expiresAt: job.expiresAt,
    retained,
    details: retained
      ? {
          kind: input.kind === "shopper" ? "Shopper preview" : "Merchant test",
          prompt: job.prompt,
          style: job.style,
          tableWidth:
            typeof input.tableWidth === "number" &&
            Number.isFinite(input.tableWidth)
              ? input.tableWidth
              : null,
          products,
          photoConsent: input.consent === true,
          hasTablePhoto: input.hasTablePhoto === true,
          provider:
            input.aiProvider === "gemini"
              ? "Google Gemini"
              : input.aiProvider === "openai"
                ? "OpenAI"
                : "Not recorded",
          sourceAvailable: !!job.sourceKey,
          outputAvailable: job.status === "succeeded" && !!job.outputKey,
        }
      : null,
  };
}

export async function merchantRequestMedia(
  shopId: string,
  id: string | undefined,
  kind: string | null,
) {
  if (!id || !idPattern.test(id) || !["source", "output"].includes(kind || ""))
    missing();
  const job = await prisma.generationJob.findFirst({
    where: { id, shopId },
    select: {
      status: true,
      sourceKey: true,
      outputKey: true,
      expiresAt: true,
      prompt: true,
    },
  });
  if (!job) missing();
  const expired = () =>
    !job.expiresAt ||
    job.expiresAt <= new Date() ||
    ["[expired]", "[deleted]"].includes(job.prompt);
  const key =
    kind === "source"
      ? job.sourceKey
      : job.status === "succeeded"
        ? job.outputKey
        : null;
  if (expired() || !key)
    throw new Response("Image is no longer retained", {
      status: 410,
      headers: privateHeaders,
    });
  try {
    const bytes = await readPrivate(key);
    if (expired()) throw new Error("expired");
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...privateHeaders,
        "Content-Type": key.endsWith(".svg") ? "image/svg+xml" : "image/png",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch {
    throw new Response("Image is no longer retained", {
      status: 410,
      headers: privateHeaders,
    });
  }
}
