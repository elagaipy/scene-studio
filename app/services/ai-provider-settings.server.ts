import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import db from "../db.server";
import {
  AI_PROVIDERS,
  isAIProvider,
  isAIPreset,
  isAllowedAIModel,
  qualityForPreset,
  type AIProvider,
  type AIPreset,
  type AISettingsSummary,
  type SaveAISettings,
} from "../domain/ai-provider-settings";
import { AppError } from "./core.server";
import { sessionEncryptionKey } from "./session-storage.server";
import { boundedBody } from "./storage.server";

const SETTINGS_ID = "global";
const unavailable = () =>
  new AppError(
    "Image generation is not configured. Please contact support.",
    "AI_UNAVAILABLE",
    503,
  );
const conflict = () =>
  new AppError(
    "AI settings changed in another session. Reload before saving.",
    "AI_SETTINGS_CONFLICT",
    409,
  );

function aad(provider: AIProvider): Buffer {
  return Buffer.from(
    JSON.stringify({
      purpose: "scene-studio-ai-provider-credential",
      version: 1,
      id: SETTINGS_ID,
      provider,
    }),
  );
}
export function sealAIProviderKey(
  value: string,
  provider: AIProvider,
  key = sessionEncryptionKey(),
): string {
  if (key.length !== 32 || !isAIProvider(provider)) throw unavailable();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad(provider));
  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return [
    "ai",
    "v1",
    nonce.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}
export function openAIProviderKey(
  value: string,
  provider: AIProvider,
  key = sessionEncryptionKey(),
): string {
  try {
    const parts = value.split(":");
    if (
      key.length !== 32 ||
      !isAIProvider(provider) ||
      parts.length !== 5 ||
      parts[0] !== "ai" ||
      parts[1] !== "v1"
    )
      throw unavailable();
    const decode = (part: string) => {
      if (!/^[a-zA-Z0-9_-]+$/.test(part)) throw unavailable();
      const bytes = Buffer.from(part, "base64url");
      if (bytes.toString("base64url") !== part) throw unavailable();
      return bytes;
    };
    const nonce = decode(parts[2]),
      tag = decode(parts[3]),
      encrypted = decode(parts[4]);
    if (nonce.length !== 12 || tag.length !== 16) throw unavailable();
    const cipher = createDecipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(aad(provider));
    cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(encrypted), cipher.final()]).toString(
      "utf8",
    );
  } catch {
    throw unavailable();
  }
}

function environmentKey(provider: AIProvider): string | undefined {
  return provider === "openai"
    ? process.env.OPENAI_API_KEY
    : process.env.GEMINI_API_KEY;
}
function validKey(value: unknown): value is string {
  return typeof value === "string" && /^[\x21-\x7e]{8,512}$/.test(value);
}
type Credential = {
  provider: string;
  keyEncrypted: string | null;
  disableEnvFallback: boolean;
};
function keyFor(
  provider: AIProvider,
  credentials: readonly Credential[],
): { apiKey?: string; source: "stored" | "environment" | "none" } {
  const row = credentials.find((entry) => entry.provider === provider);
  if (row?.keyEncrypted) {
    const apiKey = openAIProviderKey(row.keyEncrypted, provider);
    if (!validKey(apiKey)) throw unavailable();
    return { apiKey, source: "stored" };
  }
  const apiKey = row?.disableEnvFallback ? undefined : environmentKey(provider);
  return validKey(apiKey)
    ? { apiKey, source: "environment" }
    : { source: "none" };
}
async function readSettings() {
  // A single transaction snapshots the selected model, preset, and credentials.
  const [settings, credentials] = await db.$transaction(
    [
      db.aIProviderSettings.findUnique({ where: { id: SETTINGS_ID } }),
      db.aIProviderCredential.findMany(),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  const legacyQuality = process.env.OPENAI_IMAGE_QUALITY || "medium";
  const preset: AIPreset | null =
    legacyQuality === "low"
      ? "fast"
      : legacyQuality === "medium"
        ? "balanced"
        : legacyQuality === "high"
          ? "detail"
          : null;
  return {
    settings,
    credentials,
    provider: settings?.provider ?? "openai",
    model: settings?.model ?? process.env.OPENAI_IMAGE_MODEL ?? "",
    preset: settings?.preset ?? preset,
  };
}

export async function getAISettingsSummary(): Promise<AISettingsSummary> {
  const snapshot = await readSettings();
  const provider = isAIProvider(snapshot.provider)
    ? snapshot.provider
    : "openai";
  const model = isAllowedAIModel(provider, snapshot.model)
    ? snapshot.model
    : "";
  const preset = isAIPreset(snapshot.preset) ? snapshot.preset : "balanced";
  const providers = AI_PROVIDERS.map((entry) => {
    let source: "stored" | "environment" | "none" = "none";
    try {
      source = keyFor(entry.id, snapshot.credentials).source;
    } catch {
      /* Only a boolean, never an encryption error, reaches the UI. */
    }
    return { ...entry, keyConfigured: source !== "none", keySource: source };
  });
  return {
    version: snapshot.settings?.version ?? 0,
    provider,
    model,
    preset,
    configured:
      isAIProvider(snapshot.provider) &&
      isAIPreset(snapshot.preset) &&
      !!model &&
      providers.find((entry) => entry.id === provider)!.keyConfigured,
    source: snapshot.settings ? "stored" : "environment",
    updatedAt: snapshot.settings?.updatedAt.toISOString() ?? null,
    providers,
  };
}

export type ResolvedImageProviderConfig = Readonly<{
  provider: AIProvider;
  model: string;
  preset: AIPreset;
  quality: "low" | "medium" | "high";
  apiKey: string;
  version: number;
}>;
export async function resolveImageProviderConfig(): Promise<ResolvedImageProviderConfig> {
  const snapshot = await readSettings();
  if (
    !isAIProvider(snapshot.provider) ||
    !isAIPreset(snapshot.preset) ||
    !isAllowedAIModel(snapshot.provider, snapshot.model)
  )
    throw unavailable();
  let apiKey: string | undefined;
  try {
    apiKey = keyFor(snapshot.provider, snapshot.credentials).apiKey;
  } catch {
    throw unavailable();
  }
  if (!apiKey) throw unavailable();
  return Object.freeze({
    provider: snapshot.provider,
    model: snapshot.model,
    preset: snapshot.preset,
    quality: qualityForPreset(snapshot.preset),
    apiKey,
    version: snapshot.settings?.version ?? 0,
  });
}
export async function assertImageProviderConfigured(): Promise<void> {
  if (process.env.DEMO_MODE === "true" && process.env.NODE_ENV !== "production")
    return;
  await resolveImageProviderConfig();
}

export async function saveAISettings(
  input: SaveAISettings,
  actor: string,
): Promise<AISettingsSummary> {
  if (
    !isAIProvider(input.provider) ||
    !isAllowedAIModel(input.provider, input.model) ||
    !isAIPreset(input.preset) ||
    !Number.isSafeInteger(input.expectedVersion) ||
    input.expectedVersion < 0 ||
    !["keep", "replace", "remove"].includes(input.keyAction)
  ) {
    throw new AppError(
      "Select a supported provider, model, and preview preset.",
      "AI_SETTINGS_INVALID",
    );
  }
  if (typeof actor !== "string" || !/^[a-zA-Z0-9_.:@ -]{1,100}$/.test(actor))
    throw new AppError(
      "A verified operator is required.",
      "AI_SETTINGS_ACTOR",
      403,
    );
  const supplied = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  const keyAction =
    input.keyAction === "replace" && !supplied ? "keep" : input.keyAction;
  if (
    (keyAction === "replace" && !validKey(supplied)) ||
    (keyAction === "keep" && supplied)
  ) {
    throw new AppError(
      "Enter a valid API key and select Replace key, or leave the field blank to keep it.",
      "AI_KEY_INVALID",
    );
  }
  // Seal before entering the transaction; crypto errors never include key data.
  let encrypted: string | undefined;
  try {
    if (keyAction === "replace")
      encrypted = sealAIProviderKey(supplied, input.provider);
  } catch {
    throw unavailable();
  }
  try {
    await db.$transaction(
      async (tx) => {
        const current = await tx.aIProviderSettings.findUnique({
          where: { id: SETTINGS_ID },
        });
        if ((current?.version ?? 0) !== input.expectedVersion) throw conflict();
        const data = {
          provider: input.provider,
          model: input.model,
          preset: input.preset,
          version: input.expectedVersion + 1,
        };
        if (!current)
          await tx.aIProviderSettings.create({
            data: { id: SETTINGS_ID, ...data },
          });
        else if (
          !(
            await tx.aIProviderSettings.updateMany({
              where: { id: SETTINGS_ID, version: input.expectedVersion },
              data,
            })
          ).count
        )
          throw conflict();
        if (keyAction !== "keep")
          await tx.aIProviderCredential.upsert({
            where: { provider: input.provider },
            create: {
              provider: input.provider,
              keyEncrypted: encrypted ?? null,
              disableEnvFallback: keyAction === "remove",
            },
            update: {
              keyEncrypted: encrypted ?? null,
              disableEnvFallback: keyAction === "remove",
            },
          });
        await tx.auditLog.create({
          data: {
            actor,
            action: "ai.settings.updated",
            details: JSON.stringify({
              provider: input.provider,
              model: input.model,
              preset: input.preset,
              keyAction,
              version: data.version,
            }),
          },
        });
      },
      { maxWait: 10_000, timeout: 15_000 },
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2034", "P1008", "P2028"].includes(error.code)
    )
      throw conflict();
    throw error;
  }
  return getAISettingsSummary();
}

export async function testAIProviderConnection(
  input: {
    provider: AIProvider;
    model: string;
    keyAction?: "keep" | "replace" | "remove";
    apiKey?: string;
  },
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; message: string }> {
  if (
    !isAIProvider(input.provider) ||
    !isAllowedAIModel(input.provider, input.model)
  )
    throw new AppError(
      "Select a supported provider and model.",
      "AI_SETTINGS_INVALID",
    );
  if (input.keyAction === "remove")
    return { ok: false, message: "This provider key is marked for removal." };
  const supplied = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  let apiKey: string | undefined;
  try {
    apiKey =
      input.keyAction === "replace" && supplied
        ? supplied
        : keyFor(input.provider, (await readSettings()).credentials).apiKey;
    if (!validKey(apiKey))
      return {
        ok: false,
        message: "Configure a valid API key for this provider first.",
      };
    const url =
      input.provider === "openai"
        ? `https://api.openai.com/v1/models/${encodeURIComponent(input.model)}`
        : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}`;
    const response = await fetcher(url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      headers:
        input.provider === "openai"
          ? { Authorization: `Bearer ${apiKey}` }
          : { "x-goog-api-key": apiKey },
    });
    if (!response.ok) {
      await response.body?.cancel();
      return {
        ok: false,
        message:
          "The provider could not confirm access to this model. Check the key, account permissions, and model availability.",
      };
    }
    const bytes = await boundedBody(
      new Request("https://provider-metadata.local", {
        method: "POST",
        headers: {
          "Content-Length": response.headers.get("Content-Length") || "0",
        },
        body: response.body,
        duplex: "half",
      } as RequestInit),
      256 * 1024,
    );
    const metadata = JSON.parse(bytes.toString("utf8"));
    if (
      input.provider === "openai"
        ? metadata?.id !== input.model
        : metadata?.name !== `models/${input.model}`
    )
      return {
        ok: false,
        message: "The provider returned unexpected model metadata.",
      };
    return {
      ok: true,
      message:
        "The key can read this model's metadata. Image generation access and output quality still require a separate preview test.",
    };
  } catch {
    return {
      ok: false,
      message:
        "The provider connection could not be verified. Check configuration and try again.",
    };
  }
}
