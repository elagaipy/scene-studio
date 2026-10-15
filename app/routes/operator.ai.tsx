import { useEffect, useRef, useState } from "react";
import { useFetcher, useLoaderData, type HeadersFunction } from "react-router";
import { OperatorNotice } from "../components/dashboard-ui";
import { OperatorIcon } from "../components/operator-ui";
import { loader, action } from "../services/operator-ai-page.server";
import { AI_PRESETS } from "../domain/ai-provider-settings";
import styles from "../styles/operator-ai.css?url";
export { loader, action };
export const headers: HeadersFunction = ({ loaderHeaders }) => loaderHeaders;
export const links = () => [{ rel: "stylesheet", href: styles }];
export const meta = () => [{ title: "AI settings · Scene Studio Admin" }];

export default function AISettings() {
  const { settings, demo } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  return (
    <AISettingsContent
      key={settings.version}
      settings={settings}
      demo={demo}
      fetcher={fetcher}
    />
  );
}

function AISettingsContent({
  settings,
  demo,
  fetcher,
}: {
  settings: ReturnType<typeof useLoaderData<typeof loader>>["settings"];
  demo: boolean;
  fetcher: ReturnType<typeof useFetcher<typeof action>>;
}) {
  const [provider, setProvider] = useState(settings.provider);
  const [model, setModel] = useState(
    settings.model || settings.providers[0].models[0].id,
  );
  const [preset, setPreset] = useState(settings.preset);
  const [keyAction, setKeyAction] = useState("keep");
  const form = useRef<HTMLFormElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const busy = fetcher.state !== "idle";
  const selected = settings.providers.find((entry) => entry.id === provider)!;
  const currentProvider = settings.providers.find(
    (entry) => entry.id === settings.provider,
  )!;
  const currentPreset = AI_PRESETS.find(
    (entry) => entry.id === settings.preset,
  )!;
  useEffect(() => {
    if (fetcher.data) notice.current?.focus();
    if (fetcher.data?.saved) {
      form.current?.reset();
    }
  }, [fetcher.data]);
  return (
    <>
      <div className="op-page-head">
        <div>
          <p className="op-eyebrow">Image creation</p>
          <h1>AI settings</h1>
          <p className="op-subtitle">
            Choose how Scene Studio creates previews for your merchants.
          </p>
        </div>
        <span
          className={`op-pill ${settings.configured ? "op-pill-active" : ""}`}
        >
          {settings.configured ? "Ready for previews" : "Setup needed"}
        </span>
      </div>
      <div className="op-ai-summary">
        <div>
          <span className="op-ai-summary-icon">
            <OperatorIcon name="images" />
          </span>
          <div>
            <small>Current provider</small>
            <strong>{currentProvider.label}</strong>
          </div>
        </div>
        <div>
          <small>Preview mode</small>
          <strong>{currentPreset.label}</strong>
        </div>
        <div>
          <small>API key</small>
          <strong>
            {currentProvider.keyConfigured
              ? "Configured privately"
              : "Not configured"}
          </strong>
        </div>
      </div>
      <div ref={notice} tabIndex={-1} className="op-ai-notice">
        <OperatorNotice
          error={fetcher.data?.error}
          success={fetcher.data?.success}
        />
      </div>
      <div className="op-ai-layout">
        <section className="op-card" aria-labelledby="ai-config-heading">
          <div className="op-card-head">
            <div>
              <h2 id="ai-config-heading">Provider & preview quality</h2>
              <p className="op-subtitle">
                These settings apply to new previews across all merchant
                accounts.
              </p>
            </div>
          </div>
          <fetcher.Form
            ref={form}
            method="post"
            className="op-form op-card-body"
          >
            <input type="hidden" name="version" value={settings.version} />
            <div className="op-ai-fields">
              <label className="op-field" htmlFor="ai-provider">
                AI provider
                <select
                  id="ai-provider"
                  name="provider"
                  value={provider}
                  disabled={busy || demo}
                  onChange={(event) => {
                    const next = settings.providers.find(
                      (entry) => entry.id === event.target.value,
                    )!;
                    setProvider(next.id);
                    setModel(next.models[0].id);
                  }}
                >
                  {settings.providers.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="op-field" htmlFor="ai-model">
                Image model
                <select
                  id="ai-model"
                  name="model"
                  value={model}
                  disabled={busy || demo}
                  onChange={(event) => setModel(event.target.value)}
                >
                  {selected.models.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
                <small>
                  Model availability depends on your provider account.
                </small>
              </label>
            </div>
            <fieldset className="op-ai-presets" disabled={busy || demo}>
              <legend>Preview mode</legend>
              {AI_PRESETS.map((entry) => (
                <label
                  key={entry.id}
                  htmlFor={`ai-preset-${entry.id}`}
                  aria-label={entry.label}
                  className={preset === entry.id ? "is-selected" : ""}
                >
                  <input
                    type="radio"
                    id={`ai-preset-${entry.id}`}
                    name="preset"
                    value={entry.id}
                    checked={preset === entry.id}
                    onChange={() => setPreset(entry.id)}
                  />
                  <span>
                    <strong>{entry.label}</strong>
                    <small>
                      {entry.id === "fast"
                        ? "Lower detail, shorter processing. Best for quick shopper previews."
                        : entry.id === "balanced"
                          ? "A balance of visual detail and processing time."
                          : "More detail for complex scenes. Expect a longer wait."}
                    </small>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="op-ai-divider" />
            <div>
              <h3>API key</h3>
              <p className="op-subtitle">
                {selected.keyConfigured
                  ? `A ${selected.label} key is already configured. Its value is never displayed.`
                  : `Add your ${selected.label} API key to enable this provider.`}
              </p>
            </div>
            <label className="op-field" htmlFor="ai-key-action">
              Key action
              <select
                id="ai-key-action"
                name="keyAction"
                value={keyAction}
                disabled={busy || demo}
                onChange={(event) => setKeyAction(event.target.value)}
              >
                <option value="keep">Keep current key</option>
                <option value="replace">Add or replace key</option>
                <option value="remove">
                  Remove key and pause this provider
                </option>
              </select>
            </label>
            {keyAction === "replace" ? (
              <label className="op-field" htmlFor="ai-api-key">
                New API key
                <input
                  key={provider}
                  id="ai-api-key"
                  type="password"
                  name="apiKey"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={512}
                  placeholder="Paste your API key here"
                  disabled={busy || demo}
                  aria-invalid={fetcher.data?.field === "apiKey"}
                />
                <small>
                  Encrypted on the server. Never shared with merchants or added
                  to your storefront. A blank field keeps the current key.
                </small>
              </label>
            ) : null}
            {keyAction === "remove" ? (
              <label className="op-ai-check">
                <input
                  type="checkbox"
                  name="confirmRemove"
                  value="yes"
                  required
                  disabled={busy || demo}
                />
                <span>
                  I understand that new previews using this provider will stop
                  until I add another key.
                </span>
              </label>
            ) : null}
            {provider === "gemini" && keyAction !== "remove" ? (
              <label className="op-ai-check">
                <input
                  key={provider}
                  type="checkbox"
                  name="paidGoogleAccount"
                  value="yes"
                  required
                  disabled={busy || demo}
                />
                <span>
                  This Google API key uses a project with billing enabled. I
                  have reviewed{" "}
                  <a
                    href="https://ai.google.dev/gemini-api/terms"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Google’s API data terms
                  </a>{" "}
                  for shopper photos.
                </span>
              </label>
            ) : null}
            <label className="op-field" htmlFor="ai-password">
              Confirm with your admin password
              <input
                id="ai-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                maxLength={1024}
                disabled={busy || demo}
                aria-invalid={fetcher.data?.field === "password"}
              />
              <small>
                Your existing admin sign-in and authenticator protection still
                apply.
              </small>
            </label>
            <div className="op-ai-actions">
              <button
                className="op-button op-button-primary"
                name="intent"
                value="save"
                type="submit"
                disabled={busy || demo}
              >
                {busy && fetcher.formData?.get("intent") === "save"
                  ? "Saving…"
                  : "Save settings"}
              </button>
              <button
                className="op-button op-button-quiet"
                name="intent"
                value="test"
                type="submit"
                disabled={busy || demo || keyAction === "remove"}
              >
                {busy && fetcher.formData?.get("intent") === "test"
                  ? "Checking…"
                  : "Check connection"}
              </button>
            </div>
            <p className="op-ai-footnote">
              The connection check reads model information only. It does not
              generate an image or save your changes.
            </p>
          </fetcher.Form>
        </section>
        <aside className="op-ai-help">
          <section className="op-card">
            <div className="op-card-body">
              <span className="op-ai-summary-icon">
                <OperatorIcon name="clock" />
              </span>
              <h2>A faster first preview</h2>
              <p>
                Start with Fast previews. Smaller detail settings and parallel
                product-image loading reduce work before your image appears.
              </p>
              <p>
                Speed varies with the model, selected products, and provider
                traffic. Switching providers does not guarantee a faster result.
              </p>
            </div>
          </section>
          <section className="op-card">
            <div className="op-card-body">
              <h2>Choosing a provider</h2>
              <p>
                <strong>OpenAI</strong> keeps your current setup. Flare is the
                speed-focused option; Sunburst focuses on richer detail.
              </p>
              <p>
                <strong>Google Gemini</strong> offers an alternative for scenes
                built from multiple product images. It needs its own API key and
                billing-enabled Google project.
              </p>
              <p>
                Test a few scenes for product accuracy before changing the
                provider for your merchants.
              </p>
              <a href="/privacy" target="_blank" rel="noreferrer">
                Read the photo privacy notice <span aria-hidden="true">↗</span>
              </a>
            </div>
          </section>
          <section className="op-card">
            <div className="op-card-body">
              <h2>Your usage stays consistent</h2>
              <p>
                One successful preview still counts as one image. Merchant
                plans, limits and free allowances keep their existing rules.
              </p>
              <p>
                Provider charges are paid through your AI account and are
                separate from Shopify subscriptions.
              </p>
            </div>
          </section>
        </aside>
      </div>
    </>
  );
}
