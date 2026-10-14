import { useEffect, useRef, useState } from "react";
import {
  Form,
  Link,
  useActionData,
  useLoaderData,
  useNavigation,
} from "react-router";
import { action, loader } from "../services/operator-login-page.server";
export { action, loader };
import styles from "../styles/operator-auth.css?url";
export const links = () => [{ rel: "stylesheet", href: styles }];
export const meta = () => [
  { title: "Admin sign in · Scene Studio" },
  { name: "robots", content: "noindex,nofollow" },
];
export default function Login() {
  const { mfaEnabled } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const busy = useNavigation().state !== "idle";
  const [showPassword, setShowPassword] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (result?.error) errorRef.current?.focus();
  }, [result]);
  return (
    <main className="ss-auth">
      <section className="ss-auth-story" aria-labelledby="auth-story-title">
        <Link className="ss-auth-brand" to="/">
          <img
            src="/brand/scene-studio-icon.png"
            alt=""
            width="42"
            height="42"
          />
          <span>
            Scene Studio<span>ADMIN WORKSPACE</span>
          </span>
        </Link>
        <div className="ss-auth-story-copy">
          <span className="ss-auth-eyebrow">
            A little perspective. A lot of possibility.
          </span>
          <h1 id="auth-story-title">
            Your stores.
            <br />{" "}
            The bigger picture.
          </h1>
          <p>
            One considered space for your merchants, image usage, and support
            conversations.
          </p>
        </div>
        <div className="ss-auth-art">
          <img
            src="/brand/scene-studio-hero.webp"
            alt="A thoughtfully styled room with a lounge chair, coffee table, and vase"
            width="1200"
            height="800"
          />
          <div className="ss-auth-art-label">
            <span className="ss-auth-dot" />
            Made for better visual shopping
          </div>
        </div>
        <p className="ss-auth-story-footer">
          SCENE STUDIO <span>Built around your business.</span>
        </p>
      </section>
      <section className="ss-auth-panel" aria-labelledby="auth-title">
        <Link className="ss-auth-back" to="/">
          ← Back to website
        </Link>
        <div className="ss-auth-form-wrap">
          <div className="ss-auth-icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <rect x="5" y="10" width="14" height="11" rx="3" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2" />
            </svg>
          </div>
          <p className="ss-auth-eyebrow">PRIVATE ADMIN ACCESS</p>
          <h2 id="auth-title">Welcome back.</h2>
          <p className="ss-auth-intro">
            Sign in to your Scene Studio workspace.
          </p>
          <Form
            method="post"
            className="ss-auth-form"
            aria-describedby={result?.error ? "login-error" : undefined}
          >
            <div className="ss-auth-account">
              <span className="ss-auth-avatar">SN</span>
              <div>
                <strong>Scene Studio owner</strong>
                <span>Merchant management & support</span>
              </div>
            </div>
            <div className="ss-auth-field">
              <label htmlFor="password">Password</label>
              <div className="ss-auth-password">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  maxLength={1024}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>
            {mfaEnabled ? (
              <div className="ss-auth-field">
                <label htmlFor="code">
                  {useRecovery ? "Recovery code" : "Authenticator code"}
                </label>
                <input
                  key={useRecovery ? "recovery" : "totp"}
                  id="code"
                  name="code"
                  type="text"
                  inputMode={useRecovery ? "text" : "numeric"}
                  autoComplete="one-time-code"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  maxLength={100}
                  aria-describedby="code-help"
                />
                <p id="code-help" className="ss-auth-help">
                  {useRecovery
                    ? "Enter one of your saved codes. Each code works once."
                    : "Enter the current 6-digit code from your authenticator app."}
                </p>
                <button
                  className="ss-auth-text-button"
                  type="button"
                  onClick={() => setUseRecovery(!useRecovery)}
                >
                  {useRecovery
                    ? "Use authenticator instead"
                    : "Use a recovery code"}
                </button>
              </div>
            ) : null}
            {result?.error ? (
              <p
                className="ss-auth-error"
                id="login-error"
                role="alert"
                tabIndex={-1}
                ref={errorRef}
              >
                {result.error}
              </p>
            ) : null}
            <button className="ss-auth-submit" type="submit" disabled={busy}>
              {busy ? "Signing in…" : "Sign in to workspace"}
              <span aria-hidden="true">→</span>
            </button>
          </Form>
          <p className="ss-auth-security-note">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            >
              <path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z" />
              <path d="m8 12 3 3 5-6" />
            </svg>
            {mfaEnabled
              ? "Your account uses two-step verification."
              : "Add two-step verification from Security after signing in."}
          </p>
        </div>
        <p className="ss-auth-footer">
          For the Scene Studio team. <Link to="/privacy">Privacy</Link>
        </p>
      </section>
    </main>
  );
}
