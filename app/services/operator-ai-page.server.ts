import {
  data,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "react-router";
import {
  requireOperator,
  assertSameOrigin,
  rateLimit,
  verifyOperatorPassword,
} from "./security.server";
import { operatorResponseHeaders } from "./operator-headers.server";
import { boundedBody } from "./storage.server";
import { AppError } from "./core.server";
import {
  getAISettingsSummary,
  saveAISettings,
  testAIProviderConnection,
} from "./ai-provider-settings.server";
import { isAIProvider, isAIPreset } from "../domain/ai-provider-settings";

type Result = {
  error?: string;
  success?: string;
  intent?: string;
  field?: "password" | "apiKey" | "model";
  saved?: boolean;
};
export async function loader({ request }: LoaderFunctionArgs) {
  const { demo } = await requireOperator(request);
  return data(
    { settings: await getAISettingsSummary(), demo },
    { headers: operatorResponseHeaders() },
  );
}
export async function action({ request }: ActionFunctionArgs) {
  const { actor, demo } = await requireOperator(request);
  assertSameOrigin(request);
  const reply = (result: Result, status = 200) =>
    data(result, { status, headers: operatorResponseHeaders() });
  if (demo)
    return reply(
      {
        error:
          "Change AI settings in your live admin account. This preview does not send API requests.",
      },
      403,
    );
  if (
    request.headers.get("Accept")?.includes("text/html") ||
    request.headers.get("Sec-Fetch-Mode") === "navigate"
  )
    return reply(
      {
        error:
          "Enable JavaScript and reload this page before changing AI settings. Nothing was changed.",
      },
      409,
    );
  try {
    await rateLimit("operator-ai-settings", 12, 15 * 60000);
    const bytes = await boundedBody(request, 12000);
    const form = await new Request(request.url, {
      method: "POST",
      headers: { "Content-Type": request.headers.get("Content-Type") || "" },
      body: new Uint8Array(bytes),
    }).formData();
    const password = String(form.get("password") || "");
    if (
      !password ||
      password.length > 1024 ||
      !verifyOperatorPassword(password)
    )
      return reply(
        {
          error: "Enter your current admin password to confirm this change.",
          field: "password",
        },
        401,
      );
    const provider = String(form.get("provider") || "");
    const preset = String(form.get("preset") || "");
    const model = String(form.get("model") || "");
    const keyAction = String(form.get("keyAction") || "keep");
    const intent = String(form.get("intent") || "");
    const version = String(form.get("version") || "");
    if (
      !isAIProvider(provider) ||
      !isAIPreset(preset) ||
      !["keep", "replace", "remove"].includes(keyAction) ||
      !/^\d+$/.test(version) ||
      !Number.isSafeInteger(Number(version))
    )
      return reply(
        {
          error: "Choose a provider, model, and preview setting.",
          field: "model",
        },
        400,
      );
    const input = {
      provider,
      model,
      preset,
      keyAction: keyAction as "keep" | "replace" | "remove",
      apiKey: String(form.get("apiKey") || ""),
      expectedVersion: Number(version),
    };
    if (intent === "test") {
      const result = await testAIProviderConnection(input);
      return reply(
        {
          intent,
          ...(result.ok
            ? { success: result.message }
            : { error: result.message }),
        },
        result.ok ? 200 : 400,
      );
    }
    if (intent !== "save")
      return reply({ error: "Choose Save settings or Check connection." }, 400);
    if (keyAction === "remove" && form.get("confirmRemove") !== "yes")
      return reply(
        {
          error:
            "Confirm that removing this key will stop new previews for this provider.",
          field: "apiKey",
        },
        400,
      );
    if (
      provider === "gemini" &&
      keyAction !== "remove" &&
      form.get("paidGoogleAccount") !== "yes"
    )
      return reply(
        {
          error:
            "Confirm that this Google API key belongs to a project with billing enabled before using shopper photos.",
          field: "apiKey",
        },
        400,
      );
    const saved = await saveAISettings(input, actor);
    return reply({
      intent,
      saved: true,
      success: saved.configured
        ? "AI settings saved. New previews will use your selected provider and speed setting."
        : "Settings saved. New previews are paused until a valid API key and model are configured.",
    });
  } catch (error) {
    if (error instanceof Response) {
      if (error.status === 429)
        return reply(
          { error: "Too many attempts. Wait a few minutes and try again." },
          429,
        );
      if (error.status === 413)
        return reply(
          { error: "This request is too large. Nothing was changed." },
          413,
        );
      throw error;
    }
    return reply(
      {
        error:
          error instanceof AppError
            ? error.message
            : "AI settings could not be saved. Try again.",
      },
      error instanceof AppError ? error.status : 500,
    );
  }
}
