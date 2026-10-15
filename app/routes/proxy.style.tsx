import {
  data,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "react-router";
import prisma from "../db.server";
import { requireStorefront } from "../services/access.server";
import { getCatalog, resolveReferences } from "../services/catalog.server";
import { syncSubscription } from "../services/billing.server";
import { getActiveCustomPlanAssignment } from "../services/custom-plans.server";
import { createStorefrontBrandingResolver } from "../services/branding.server";
import { AppError, reserveGeneration } from "../services/core.server";
import { previewFailure } from "../services/preview-errors.server";
import { publicProxyBoundary } from "../services/public-proxy.server";
import { retentionMinutes } from "../services/config.server";
import {
  getAISettingsSummary,
  resolveImageProviderConfig,
} from "../services/ai-provider-settings.server";
import {
  issueStorefrontToken,
  rateLimit,
  sha256,
  verifyStorefrontToken,
} from "../services/security.server";
import {
  boundedBody,
  deletePrivate,
  normalizePhoto,
  readPrivate,
  savePrivate,
} from "../services/storage.server";
const resolveStorefrontBranding =
  createStorefrontBrandingResolver(syncSubscription);
const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
export async function loader(args: LoaderFunctionArgs) {
  return publicProxyBoundary(() => loadProxy(args));
}
async function loadProxy({ request }: LoaderFunctionArgs) {
  const { shop, admin, demo } = await requireStorefront(request),
    url = new URL(request.url),
    intent = url.searchParams.get("intent") || "session";
  if (shop.status !== "active")
    throw new Response("Styling is currently unavailable", {
      status: 403,
      headers,
    });
  if (!shop.widgetEnabled)
    throw new AppError(
      "Styling is turned off for this store. The store owner can turn it on in Scene Studio's Widget settings.",
      "WIDGET_DISABLED",
      403,
    );
  // App proxy requests carry a signed shop identity. A preview additionally requires a random capability.
  if (intent === "status" || intent === "image") {
    const token = url.searchParams.get("token") || "";
    if (token.length < 40 || token.length > 128)
      throw new Response("Preview not found", { status: 404, headers });
    const job = await prisma.generationJob.findFirst({
      where: {
        id: url.searchParams.get("job") || "",
        shopId: shop.id,
        previewTokenHash: sha256(token),
      },
    });
    if (!job) throw new Response("Preview not found", { status: 404, headers });
    if (!job.expiresAt || job.expiresAt <= new Date())
      throw new Response("This preview expired. Create another preview.", {
        status: 410,
        headers,
      });
    if (intent === "status")
      return data(
        {
          status: job.status,
          message: job.failure,
          expiresAt: job.expiresAt.toISOString(),
        },
        { headers },
      );
    if (job.status !== "succeeded" || !job.outputKey)
      throw new Response("Preview not ready", { status: 409, headers });
    try {
      return new Response(new Uint8Array(await readPrivate(job.outputKey)), {
        headers: {
          ...headers,
          "Content-Type": job.outputKey.endsWith("svg")
            ? "image/svg+xml"
            : "image/png",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      });
    } catch {
      throw new Response("Preview expired", { status: 410, headers });
    }
  }
  await rateLimit(`storefront-read:${shop.id}`, 3000, 60000);
  if (intent === "catalog")
    return data(
      await getCatalog(
        admin,
        url.searchParams.get("q") || "",
        url.searchParams.get("after") || undefined,
      ),
      { headers },
    );
  if (intent !== "session")
    throw new Response("Unknown request", { status: 400 });
  const ai = demo
    ? { provider: "openai", version: 0 }
    : await getAISettingsSummary();
  return data(
    {
      token: issueStorefrontToken(shop.id),
      aiProvider: ai.provider,
      aiConfigVersion: ai.version,
      aiProviderLabel: ai.provider === "gemini" ? "Google Gemini" : "OpenAI",
      demo,
      retentionMinutes,
      branding: await resolveStorefrontBranding(
        {
          ...shop,
          complimentary: Boolean(await getActiveCustomPlanAssignment(shop.id)),
        },
        demo,
      ),
    },
    { headers },
  );
}
export async function action(args: ActionFunctionArgs) {
  return publicProxyBoundary(() => acceptPreview(args));
}
async function acceptPreview({ request }: ActionFunctionArgs) {
  const { shop, admin, demo } = await requireStorefront(request);
  if (shop.status !== "active")
    throw new Response("Styling is currently unavailable", {
      status: 403,
      headers,
    });
  if (!shop.widgetEnabled)
    throw new AppError(
      "Styling is turned off for this store. The store owner can turn it on in Scene Studio's Widget settings.",
      "WIDGET_DISABLED",
      403,
    );
  // Shopify signs the tenant query; bind browser capability to that verified tenant.
  const bytes = await boundedBody(request, 7 * 1024 * 1024);
  const form = await new Request(request.url, {
    method: "POST",
    headers: { "Content-Type": request.headers.get("Content-Type") || "" },
    body: new Uint8Array(bytes),
  }).formData();
  const sessionKey = verifyStorefrontToken(
    shop.id,
    String(form.get("session") || ""),
  );
  await rateLimit(`storefront-generate:${shop.id}:${sessionKey}`, 3, 3600000);
  await rateLimit(
    `storefront-generate:${shop.id}`,
    Math.min(Number(process.env.MAX_IMAGES_PER_SHOP_PER_HOUR) || 100, 1000),
    3600000,
  );
  const ai = demo
    ? { provider: "openai", version: 0 }
    : await resolveImageProviderConfig();
  const sentProvider = String(form.get("aiProvider") || "");
  const sentVersion = String(form.get("aiConfigVersion") || "");
  const submittedPhoto = form.get("photo");
  const photoProvided =
    submittedPhoto instanceof File && submittedPhoto.size > 0;
  if (
    (photoProvided || sentProvider || sentVersion) &&
    (sentProvider !== ai.provider ||
      !/^\d+$/.test(sentVersion) ||
      Number(sentVersion) !== ai.version)
  )
    throw new AppError(
      "The AI settings changed. Refresh this page, review the photo privacy note, and try again.",
      "AI_CONFIGURATION_CHANGED",
      409,
    );
  if (!demo) {
    // Complimentary access is checked again atomically when reserving. Shopify access requires a fresh billing snapshot.
    if (!(await getActiveCustomPlanAssignment(shop.id))) {
      await syncSubscription(shop.id, shop.domain);
    }
  }
  const prompt = String(form.get("prompt") || ""),
    style = String(form.get("style") || "minimal"),
    width = Number(form.get("width") || 0);
  if (
    prompt.length > 1200 ||
    !["minimal", "celebration", "everyday"].includes(style) ||
    (width && (!Number.isFinite(width) || width < 20 || width > 600))
  )
    throw new Response("Check the styling direction and table width.", {
      status: 400,
    });
  const requestKey = String(form.get("requestId") || "");
  if (!/^[a-f0-9-]{36}$/.test(requestKey))
    throw new Response("Invalid generation request", { status: 400 });
  let selection: unknown;
  try {
    selection = JSON.parse(String(form.get("selection") || "[]"));
  } catch {
    throw new Response("Invalid product selection", { status: 400 });
  }
  const products = await resolveReferences(admin, selection);
  const idempotencyKey = `shopper:${sessionKey}:${requestKey}`;
  const existing = await prisma.generationJob.findUnique({
    where: { shopId_idempotencyKey: { shopId: shop.id, idempotencyKey } },
  });
  const photo = form.get("photo");
  let sourceKey: string | undefined, photoHash: string | undefined;
  const hasTablePhoto = photo instanceof File && photo.size > 0;
  if (photo instanceof File && photo.size > 0) {
    if (form.get("consent") !== "yes")
      throw new Response(
        "Consent is required to send your photo for image generation.",
        { status: 400 },
      );
    const normalized = await normalizePhoto(
      Buffer.from(await photo.arrayBuffer()),
    );
    photoHash = sha256(normalized.toString("base64"));
    if (!existing) sourceKey = await savePrivate(normalized);
  }
  // Opaque random client request UUID doubles as a private preview capability. Persist only its hash.
  const previewToken = sha256(`${requestKey}:${sessionKey}`);
  try {
    const inputJson = JSON.stringify({
      kind: "shopper",
      aiProvider: ai.provider,
      aiConfigVersion: ai.version,
      products,
      tableWidth: width || undefined,
      consent: form.get("consent") === "yes",
      hasTablePhoto,
      photoHash,
    });
    if (existing) {
      if (
        existing.prompt !==
          (prompt || "Arrange the selected products naturally.") ||
        existing.style !== style ||
        existing.inputJson !== inputJson ||
        existing.previewTokenHash !== sha256(previewToken)
      )
        throw new Response(
          "Request identifier already used for another preview",
          { status: 409 },
        );
      if (!existing.expiresAt || existing.expiresAt <= new Date())
        throw new Response("Preview expired", { status: 410 });
      return data(
        {
          jobId: existing.id,
          token: previewToken,
          demo,
          expiresAt: existing.expiresAt,
        },
        { status: 202, headers },
      );
    }
    const job = await reserveGeneration(shop.id, {
      idempotencyKey,
      prompt: prompt || "Arrange the selected products naturally.",
      style,
      inputJson,
      sourceKey,
      previewTokenHash: sha256(previewToken),
      expiresAt: new Date(Date.now() + retentionMinutes * 60000),
    });
    if (sourceKey && job.sourceKey !== sourceKey)
      await deletePrivate(sourceKey);
    return data(
      { jobId: job.id, token: previewToken, demo, expiresAt: job.expiresAt },
      { status: 202, headers },
    );
  } catch (error) {
    if (sourceKey && sourceKey !== existing?.sourceKey)
      await deletePrivate(sourceKey).catch(() => undefined);
    if (error instanceof Response) throw error;
    const failure = previewFailure(error);
    return data({ error: failure.error }, { status: failure.status, headers });
  }
}
