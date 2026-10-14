import {
  data,
  redirect,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "react-router";
import { isDemo } from "./config.server";
import {
  assertSameOrigin,
  clearLegacyOperatorSession,
  createOperatorSession,
  rateLimit,
  requireOperator,
  verifyOperatorPassword,
} from "./security.server";
import {
  getOperatorMfaStatus,
  verifyOperatorSecondFactor,
} from "./operator-mfa.server";
import { operatorResponseHeaders } from "./operator-headers.server";
export async function loader({ request }: LoaderFunctionArgs) {
  if (
    isDemo &&
    ["localhost", "127.0.0.1"].includes(new URL(request.url).hostname)
  )
    return redirect("/operator");
  let signedIn = false;
  try {
    await requireOperator(request);
    signedIn = true;
  } catch (error) {
    if (!(error instanceof Response && error.status === 302)) throw error;
  }
  if (signedIn)
    return redirect("/operator", { headers: operatorResponseHeaders() });
  const status = await getOperatorMfaStatus();
  return data(
    { mfaEnabled: status.enabled },
    { headers: operatorResponseHeaders() },
  );
}
export async function action({ request }: ActionFunctionArgs) {
  assertSameOrigin(request);
  try {
    await rateLimit("operator-login-global", 20, 15 * 60000);
  } catch (error) {
    if (!(error instanceof Response && error.status === 429)) throw error;
    return data(
      {
        error:
          "Too many sign-in attempts. Please wait 15 minutes and try again.",
      },
      { status: 429, headers: operatorResponseHeaders(error.headers) },
    );
  }
  if (Number(request.headers.get("Content-Length") || "0") > 10000)
    return data(
      { error: "This sign-in request is too large." },
      { status: 413, headers: operatorResponseHeaders() },
    );
  const form = await request.formData();
  const password = String(form.get("password") || "");
  const invalid = () =>
    data(
      {
        error:
          "Sign-in details could not be verified. Check your password and, if enabled, use a new authenticator or unused recovery code.",
      },
      { status: 401, headers: operatorResponseHeaders() },
    );
  if (!password || password.length > 1024 || !verifyOperatorPassword(password))
    return invalid();
  const status = await getOperatorMfaStatus();
  let verifiedVersion: string | undefined;
  if (status.enabled) {
    const factor = String(form.get("code") || "");
    if (!factor || factor.length > 100) return invalid();
    const verified = await verifyOperatorSecondFactor(
      factor,
      status.authVersion,
    );
    if (!verified) return invalid();
    verifiedVersion = verified.authVersion;
  }
  const headers = operatorResponseHeaders();
  headers.append("Set-Cookie", await clearLegacyOperatorSession());
  headers.append("Set-Cookie", await createOperatorSession(verifiedVersion));
  return redirect("/operator", { headers });
}
