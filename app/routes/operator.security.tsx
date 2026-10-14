import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Form,
  useActionData,
  useLoaderData,
  useNavigation,
} from "react-router";
import {
  action,
  loader,
  type Enrollment,
} from "../services/operator-security-page.server";
export { action, loader };
import { OperatorIcon } from "../components/operator-ui";
import { dateTime } from "../components/dashboard-ui";
import styles from "../styles/operator-security.css?url";
export const links = () => [{ rel: "stylesheet", href: styles }];
export const meta = () => [{ title: "Security · Scene Studio Admin" }];

// React uses the server snapshot for SSR and the initial hydration render, then
// reads the client snapshot before enabling actions that return one-time codes.
const subscribeToHydration = () => () => {};
const clientHydrationSnapshot = () => true;
const serverHydrationSnapshot = () => false;

function PasswordField({ id }: { id: string }) {
  return (
    <label className="op-field" htmlFor={id}>
      <span>Current password</span>
      <input
        id={id}
        name="password"
        type="password"
        autoComplete="current-password"
        maxLength={1024}
        required
      />
    </label>
  );
}
function FactorField({ id }: { id: string }) {
  return (
    <label className="op-field" htmlFor={id}>
      <span>Authenticator or recovery code</span>
      <input
        id={id}
        name="code"
        autoComplete="one-time-code"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={100}
        required
      />
    </label>
  );
}
export default function OperatorSecurity() {
  const { demo, status } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const busy = useNavigation().state !== "idle";
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    clientHydrationSnapshot,
    serverHydrationSnapshot,
  );
  const [presentation, setPresentation] = useState<{
    result: typeof result;
    enrollment: Enrollment | undefined;
    codes: string[] | undefined;
    copied: boolean;
  }>(() => ({
    result,
    enrollment: result?.completed ? undefined : result?.enrollment,
    codes: result?.recoveryCodes,
    copied: false,
  }));

  // Adjust retained action state before rendering children. Invalid confirmation
  // keeps enrollment intact; completion discards obsolete secrets immediately.
  // Comparing the action result also lets explicit dismissal stay dismissed.
  if (result !== presentation.result) {
    setPresentation({
      result,
      enrollment: result?.completed
        ? undefined
        : (result?.enrollment ?? presentation.enrollment),
      codes:
        result?.recoveryCodes ??
        (result?.completed ? undefined : presentation.codes),
      copied: result?.recoveryCodes ? false : presentation.copied,
    });
  }
  const { enrollment, codes, copied } = presentation;
  const messageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result?.error || result?.success) messageRef.current?.focus();
  }, [result]);
  const submit = (text: string) => (
    <button type="submit" className="op-button" disabled={busy || !hydrated}>
      {busy ? "Verifying…" : text}
    </button>
  );
  return (
    <div className="op-security">
      <noscript>
        <p className="op-notice">
          Enable JavaScript to change security settings and receive your
          recovery codes safely.
        </p>
      </noscript>
      <div className="op-page-head">
        <div>
          <p className="op-eyebrow">ACCOUNT PROTECTION</p>
          <h1>Security, made simple.</h1>
          <p className="op-subtitle">
            Keep your merchant accounts and business data in trusted hands.
          </p>
        </div>
        <span
          className={`op-security-badge ${status.enabled ? "is-enabled" : ""}`}
        >
          <OperatorIcon name="shield" />
          {status.enabled ? "Two-step verification on" : "Password protected"}
        </span>
      </div>
      {result?.error || result?.success ? (
        <div
          ref={messageRef}
          tabIndex={-1}
          role={result.error ? "alert" : "status"}
          className={`op-notice ${result.error ? "op-notice-error" : "op-notice-success"}`}
        >
          {result.error || result.success}
        </div>
      ) : null}
      {demo ? (
        <p className="op-notice">
          This is a preview. Open your live admin dashboard to set up an
          authenticator.
        </p>
      ) : null}
      {codes ? (
        <section
          className="op-card op-security-recovery"
          aria-labelledby="recovery-title"
        >
          <div className="op-card-head">
            <div>
              <p className="op-eyebrow">SAVE BEFORE YOU LEAVE</p>
              <h2 id="recovery-title">Your recovery codes</h2>
            </div>
            <OperatorIcon name="shield" />
          </div>
          <div className="op-card-body">
            <p>
              Keep these in your password manager or another safe place. Use a
              recovery code with your password if you lose access to your
              authenticator. Each code works once.
            </p>
            <p>
              <strong>
                These codes will not be shown again after you leave this page.
              </strong>
            </p>
            <ul className="op-recovery-codes">
              {codes.map((code) => (
                <li key={code}>
                  <code>{code}</code>
                </li>
              ))}
            </ul>
            <div className="op-security-actions">
              <button
                type="button"
                className="op-button op-button-quiet"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(codes.join("\n"));
                    setPresentation((previous) => ({
                      ...previous,
                      copied: true,
                    }));
                  } catch {
                    setPresentation((previous) => ({
                      ...previous,
                      copied: false,
                    }));
                  }
                }}
              >
                {copied ? "Copied" : "Copy codes"}
              </button>
              <button
                type="button"
                className="op-button"
                onClick={() =>
                  setPresentation((previous) => ({
                    ...previous,
                    codes: undefined,
                    copied: false,
                  }))
                }
              >
                I’ve saved my codes
              </button>
            </div>
          </div>
        </section>
      ) : null}
      <div className="op-security-grid">
        <section className="op-card" aria-labelledby="authenticator-title">
          <div className="op-card-head">
            <div>
              <h2 id="authenticator-title">Authenticator app</h2>
              <p className="op-subtitle">
                A second check that only you can complete.
              </p>
            </div>
            <span className="op-security-icon">
              <OperatorIcon name="shield" />
            </span>
          </div>
          <div className="op-card-body">
            {status.enabled ? (
              <>
                <p className="op-security-enabled">
                  <span />
                  Two-step verification is active
                </p>
                <p>
                  Sign-in requires your password and a current code from your
                  authenticator app.
                </p>
                <div className="op-security-facts">
                  <div>
                    <span>Enabled</span>
                    <strong>{dateTime(status.enabledAt)}</strong>
                  </div>
                  <div>
                    <span>Recovery codes left</span>
                    <strong>{status.recoveryCodesRemaining} of 10</strong>
                  </div>
                  <div>
                    <span>Session lifetime</span>
                    <strong>8 hours</strong>
                  </div>
                </div>
                {status.recoveryCodesRemaining < 3 ? (
                  <p className="op-notice">
                    You’re running low on recovery codes. Generate a new set
                    below.
                  </p>
                ) : null}
              </>
            ) : enrollment ? (
              <>
                <ol className="op-security-steps">
                  <li>
                    <strong>Scan with your authenticator</strong>
                    <p>
                      Open your authenticator app, add an account, and scan this
                      QR code. Keep the QR code and setup key private.
                    </p>
                  </li>
                </ol>
                <img
                  className="op-security-qr"
                  src={enrollment.qr}
                  width="256"
                  height="256"
                  alt="Private QR code for setting up your Scene Studio authenticator"
                />
                <details className="op-security-manual">
                  <summary>Can’t scan the code?</summary>
                  <p>
                    Add an account manually using this setup key. Choose
                    time-based codes.
                  </p>
                  <code>{enrollment.secret}</code>
                </details>
                <Form method="post" className="op-security-form">
                  <input type="hidden" name="intent" value="confirm" />
                  <input
                    type="hidden"
                    name="authVersion"
                    value={enrollment.authVersion}
                  />
                  <input
                    type="hidden"
                    name="bindingToken"
                    value={enrollment.bindingToken}
                  />
                  <h3>Verify and turn on</h3>
                  <p>
                    Enter your password again and the current 6-digit code.
                    Setup expires after 10 minutes.
                  </p>
                  <PasswordField id="confirm-password" />
                  <label className="op-field" htmlFor="setup-code">
                    <span>6-digit authenticator code</span>
                    <input
                      id="setup-code"
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                    />
                  </label>
                  {submit("Turn on two-step verification")}
                </Form>
                <button
                  type="button"
                  className="op-security-link"
                  onClick={() =>
                    setPresentation((previous) => ({
                      ...previous,
                      enrollment: undefined,
                    }))
                  }
                >
                  Start setup again
                </button>
              </>
            ) : (
              <>
                <p>
                  Add a code from your authenticator app to protect this admin
                  account, even if someone learns your password.
                </p>
                <ol className="op-security-steps">
                  <li>
                    <strong>Confirm your password</strong>
                    <p>Make sure it’s you making this change.</p>
                  </li>
                  <li>
                    <strong>Scan your private QR code</strong>
                    <p>Add Scene Studio to your authenticator app.</p>
                  </li>
                  <li>
                    <strong>Verify and save recovery codes</strong>
                    <p>Turn protection on once your first code works.</p>
                  </li>
                </ol>
                <Form method="post" className="op-security-form">
                  <input type="hidden" name="intent" value="begin" />
                  <input
                    type="hidden"
                    name="authVersion"
                    value={status.authVersion}
                  />
                  <PasswordField id="setup-password" />
                  <button
                    type="submit"
                    className="op-button"
                    disabled={busy || demo || !hydrated}
                  >
                    {busy ? "Preparing…" : "Set up authenticator"}
                    <OperatorIcon name="arrow" />
                  </button>
                </Form>
              </>
            )}
          </div>
        </section>
        <aside className="op-security-aside">
          <section className="op-card">
            <div className="op-card-body">
              <p className="op-eyebrow">GOOD TO KNOW</p>
              <h2>
                A small step.
                <br />{" "}A stronger account.
              </h2>
              <p>
                Authenticator codes change every 30 seconds. Wait for a fresh
                code if you just used one. Keep your phone’s date and time set
                automatically.
              </p>
              <hr />
              <h3>Your password still matters</h3>
              <p>
                Use a unique password and store it in a password manager.
                Pasting passwords and codes is supported.
              </p>
              <hr />
              <h3>Keep a way back in</h3>
              <p>
                Save recovery codes somewhere you can reach without your phone.
                Never share them in support tickets or chat.
              </p>
            </div>
          </section>
          <p className="op-security-footnote">
            Changing two-step verification signs out older sessions. This
            browser receives a fresh session after verification.
          </p>
        </aside>
      </div>
      {status.enabled && !demo ? (
        <section className="op-card">
          <div className="op-card-head">
            <div>
              <h2>Recovery & account changes</h2>
              <p className="op-subtitle">
                These actions require your password and a fresh verification
                code.
              </p>
            </div>
          </div>
          <div className="op-card-body op-security-maintenance">
            <details>
              <summary>Generate new recovery codes</summary>
              <Form method="post" className="op-security-form">
                <input type="hidden" name="intent" value="rotate" />
                <input
                  type="hidden"
                  name="authVersion"
                  value={status.authVersion}
                />
                <PasswordField id="rotate-password" />
                <FactorField id="rotate-code" />
                <label className="op-security-check">
                  <input type="checkbox" name="confirm" value="yes" required />
                  <span>
                    I understand all previous recovery codes will stop working.
                  </span>
                </label>
                {submit("Generate new codes")}
              </Form>
            </details>
            <details>
              <summary>Turn off two-step verification</summary>
              <p>
                Your account will rely on your password alone. Use a recovery
                code if you can’t access your authenticator.
              </p>
              <Form method="post" className="op-security-form">
                <input type="hidden" name="intent" value="disable" />
                <input
                  type="hidden"
                  name="authVersion"
                  value={status.authVersion}
                />
                <PasswordField id="disable-password" />
                <FactorField id="disable-code" />
                <label className="op-security-check">
                  <input type="checkbox" name="confirm" value="yes" required />
                  <span>
                    I want to turn off authenticator protection and invalidate
                    my recovery codes.
                  </span>
                </label>
                {submit("Turn off verification")}
              </Form>
            </details>
          </div>
        </section>
      ) : null}
    </div>
  );
}
