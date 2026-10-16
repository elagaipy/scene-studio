import { useCallback, useEffect, useState } from "react";
import {
  publishedBlockStatus,
  type PublishedBlockStatus,
} from "../services/storefront-setup";

type CheckStatus = PublishedBlockStatus | "loading" | "demo";

const statusCopy: Record<CheckStatus, string> = {
  loading: "Checking your published theme…",
  active: "Scene Studio block is active in your published theme.",
  "not-added": "Scene Studio block is not added to your published theme.",
  unavailable: "Scene Studio block is unavailable in your published theme.",
  unknown:
    "We could not check your published theme. Retry or check the theme editor.",
  demo: "Local demo: published theme status is not available.",
};

export function StorefrontSetup({
  shopId,
  demo,
  widgetEnabled,
  accountReady,
}: {
  shopId: string;
  demo: boolean;
  widgetEnabled: boolean;
  accountReady: boolean;
}) {
  const [status, setStatus] = useState<CheckStatus>(demo ? "demo" : "loading");
  const [attempt, setAttempt] = useState(0);
  const [checking, setChecking] = useState(!demo);
  const storageKey = `scene-studio:setup-dismissed:${shopId}:v1`;
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(storageKey) === "true";
    } catch {
      return false;
    }
  });
  const complete =
    !demo && status === "active" && widgetEnabled && accountReady;
  const refresh = useCallback(() => {
    setChecking(true);
    setAttempt((value) => value + 1);
  }, []);
  useEffect(() => {
    if (demo) return;
    let current = true;
    const timer = window.setTimeout(() => {
      current = false;
      setStatus("unknown");
      setChecking(false);
    }, 10000);
    Promise.resolve()
      .then(() => window.shopify.app.extensions())
      .then((extensions) => {
        if (current) setStatus(publishedBlockStatus(extensions));
      })
      .catch(() => {
        if (current) setStatus("unknown");
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (current) setChecking(false);
      });
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [attempt, demo, shopId]);

  useEffect(() => {
    if (demo) return;

    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [demo, refresh]);

  const dismiss = (value: boolean) => {
    setDismissed(value);
    try {
      window.localStorage.setItem(storageKey, String(value));
    } catch {
      /* Dismissal still works for this view when storage is unavailable. */
    }
  };

  return (
    <s-section slot="aside" heading="Storefront setup">
      <s-stack direction="block" gap="base">
        <div role="status" aria-live="polite">
          <s-paragraph
            tone={
              status === "active"
                ? "success"
                : status === "unknown"
                  ? "critical"
                  : "neutral"
            }
          >
            {statusCopy[status]}
          </s-paragraph>
        </div>
        {!demo && (
          <s-button
            variant="tertiary"
            {...(checking ? { disabled: true, loading: true } : {})}
            onClick={refresh}
          >
            Check theme again
          </s-button>
        )}
        {complete && dismissed ? (
          <s-button variant="tertiary" onClick={() => dismiss(false)}>
            Show setup guide
          </s-button>
        ) : (
          <>
            {complete && <s-badge tone="success">Setup steps complete</s-badge>}
            <s-unordered-list>
              <s-list-item>
                <s-link href="/app/usage">
                  Review your image limit and budget.
                </s-link>
              </s-list-item>
              <s-list-item>
                {widgetEnabled
                  ? "Shopper generation is enabled."
                  : "Enable shopper generation in widget settings."}
              </s-list-item>
              <s-list-item>
                {status === "active"
                  ? "The block is added to your published theme."
                  : "Add the Scene Studio block to your theme, then save and publish when ready."}
              </s-list-item>
              {!accountReady && (
                <s-list-item>
                  <s-link href="/app/plans">
                    Review your plan or custom allowance.
                  </s-link>
                </s-list-item>
              )}
            </s-unordered-list>
            <s-paragraph color="subdued">
              Theme status checks the published theme. Blocks in draft themes do
              not appear here. Image and spending limits still apply.
            </s-paragraph>
            <s-button href="/app/settings">
              {complete ? "Review widget settings" : "Continue setup"}
            </s-button>
            {complete && (
              <s-button variant="tertiary" onClick={() => dismiss(true)}>
                Hide setup guide
              </s-button>
            )}
          </>
        )}
      </s-stack>
    </s-section>
  );
}
