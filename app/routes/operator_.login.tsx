import {
  Form,
  data,
  redirect,
  useActionData,
  useNavigation,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "react-router";
import { isDemo } from "../services/config.server";
import {
  assertSameOrigin,
  clearLegacyOperatorSession,
  createOperatorSession,
  rateLimit,
  verifyOperatorPassword,
} from "../services/security.server";
export async function loader({ request }: LoaderFunctionArgs) {
  if (
    isDemo &&
    ["localhost", "127.0.0.1"].includes(new URL(request.url).hostname)
  )
    return redirect("/operator");
  return null;
}
export async function action({ request }: ActionFunctionArgs) {
  assertSameOrigin(request);
  await rateLimit("operator-login-global", 20, 15 * 60000);
  const form = await request.formData();
  const password = String(form.get("password") || "");
  if (password.length > 1024 || !verifyOperatorPassword(password))
    return data({ error: "Invalid password." }, { status: 401 });
  const headers = new Headers();
  headers.append("Set-Cookie", await clearLegacyOperatorSession());
  headers.append("Set-Cookie", await createOperatorSession());
  return redirect("/operator", { headers });
}
export default function Login() {
  const result = useActionData<typeof action>(),
    busy = useNavigation().state !== "idle";
  return (
    <main
      style={{
        maxWidth: 440,
        margin: "12vh auto",
        padding: 24,
        fontFamily: "Inter, sans-serif",
      }}
    >
      <h1>Scene Studio</h1>
      <h2>Operator sign in</h2>
      <p>Manage stores, image usage and support.</p>
      <Form method="post">
        <label htmlFor="password">Operator password</label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          style={{
            display: "block",
            width: "100%",
            padding: 12,
            margin: "12px 0",
            boxSizing: "border-box",
          }}
        />
        {result?.error && <p role="alert">{result.error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </Form>
    </main>
  );
}
