import QRCode from "qrcode";
import {
  data,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "react-router";
import {
  assertSameOrigin,
  clearLegacyOperatorSession,
  createOperatorSession,
  operatorSessionBinding,
  rateLimit,
  requireOperator,
  verifyOperatorPassword,
} from "./security.server";
import {
  beginOperatorMfaEnrollment,
  confirmOperatorMfaEnrollment,
  disableOperatorMfa,
  getOperatorMfaStatus,
  OperatorMfaError,
  rotateOperatorRecoveryCodes,
} from "./operator-mfa.server";
import { operatorResponseHeaders } from "./operator-headers.server";
export type Enrollment = {
  secret: string;
  qr: string;
  bindingToken: string;
  expiresAt: string;
  authVersion: string;
};
type Result = {
  error?: string;
  success?: string;
  enrollment?: Enrollment;
  recoveryCodes?: string[];
  completed?: boolean;
};
export async function loader({ request }: LoaderFunctionArgs) {
  const operator = await requireOperator(request);
  if (operator.demo)
    return data(
      {
        demo: true,
        status: {
          enabled: false,
          enabledAt: null,
          authVersion: "preview",
          recoveryCodesRemaining: 0,
        },
      },
      { headers: operatorResponseHeaders() },
    );
  const status = await getOperatorMfaStatus();
  return data(
    {
      demo: false,
      status: {
        enabled: status.enabled,
        enabledAt: status.enabledAt,
        authVersion: status.authVersion,
        recoveryCodesRemaining: status.recoveryCodesRemaining,
      },
    },
    { headers: operatorResponseHeaders() },
  );
}
export async function action({ request }: ActionFunctionArgs) {
  const operator = await requireOperator(request);
  assertSameOrigin(request);
  const reply = (
    result: Result,
    status = 200,
    headers = operatorResponseHeaders(),
  ) => data(result, { status, headers });
  // Document POST revalidation retains the old cookie and can discard one-time
  // recovery codes after a credential change. Only the hydrated fetch flow may
  // mutate security settings; it receives the fresh cookie before revalidation.
  if (
    request.headers.get("Accept")?.includes("text/html") ||
    request.headers.get("Sec-Fetch-Mode") === "navigate"
  )
    return reply(
      {
        error:
          "Enable JavaScript and reload this page before changing security settings. Nothing was changed.",
      },
      409,
    );
  if (operator.demo)
    return reply(
      { error: "Security setup is available on your live admin account." },
      403,
    );
  try {
    await rateLimit("operator-security-actions", 15, 15 * 60000);
    if (Number(request.headers.get("Content-Length") || "0") > 10000)
      return reply({ error: "This request is too large." }, 413);
    const form = await request.formData();
    const password = String(form.get("password") || "");
    if (
      !password ||
      password.length > 1024 ||
      !verifyOperatorPassword(password)
    )
      return reply(
        { error: "Check your current password and try again." },
        401,
      );
    const status = await getOperatorMfaStatus();
    const expectedVersion = String(form.get("authVersion") || "");
    if (expectedVersion !== status.authVersion)
      throw new OperatorMfaError("STALE_STATE");
    const intent = String(form.get("intent") || "");
    if (intent === "begin") {
      const enrollment = await beginOperatorMfaEnrollment({
        sessionBinding: await operatorSessionBinding(request),
        expectedVersion,
      });
      const qr = await QRCode.toDataURL(enrollment.otpauthUri, {
        errorCorrectionLevel: "M",
        margin: 4,
        width: 256,
      });
      return reply({
        enrollment: {
          secret: enrollment.secret,
          qr,
          bindingToken: enrollment.bindingToken,
          expiresAt: enrollment.expiresAt.toISOString(),
          authVersion: expectedVersion,
        },
      });
    }
    const code = String(form.get("code") || "");
    if (!code || code.length > 100)
      return reply(
        {
          error:
            "Enter a current authenticator code or an unused recovery code.",
        },
        400,
      );
    let changed: { authVersion: string; recoveryCodes?: string[] };
    let success: string;
    if (intent === "confirm") {
      changed = await confirmOperatorMfaEnrollment({
        sessionBinding: await operatorSessionBinding(request),
        bindingToken: String(form.get("bindingToken") || ""),
        code,
        expectedVersion,
      });
      success = "Two-step verification is on. Save your recovery codes below.";
    } else if (intent === "rotate" && form.get("confirm") === "yes") {
      changed = await rotateOperatorRecoveryCodes({ code, expectedVersion });
      success = "Your recovery codes have been replaced. Save this new set.";
    } else if (intent === "disable" && form.get("confirm") === "yes") {
      changed = await disableOperatorMfa({ code, expectedVersion });
      success =
        "Two-step verification is off. Your password is still required to sign in.";
    } else
      return reply(
        { error: "Choose a security action and confirm it before continuing." },
        400,
      );
    const headers = operatorResponseHeaders();
    headers.append("Set-Cookie", await clearLegacyOperatorSession());
    headers.append(
      "Set-Cookie",
      await createOperatorSession(changed.authVersion),
    );
    return reply(
      { success, recoveryCodes: changed.recoveryCodes, completed: true },
      200,
      headers,
    );
  } catch (error) {
    if (error instanceof OperatorMfaError)
      return reply(
        { error: error.message },
        error.code === "CONFIGURATION" ? 503 : 400,
      );
    if (error instanceof Response && error.status === 429)
      return reply(
        {
          error:
            "Too many attempts. Please wait 15 minutes before trying again.",
        },
        429,
        operatorResponseHeaders(error.headers),
      );
    throw error;
  }
}
