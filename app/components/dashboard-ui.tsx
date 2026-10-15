import { useEffect, useRef, type ReactNode } from "react";
import { Form, useNavigation } from "react-router";
import styles from "../styles/dashboard.css?url";

export const dashboardLinks = () => [{ rel: "stylesheet", href: styles }];
export const count = (value: number) =>
  new Intl.NumberFormat("en-US").format(value);
export const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
export const date = (value: string | Date | null | undefined) =>
  value
    ? new Intl.DateTimeFormat("en-US", {
        dateStyle: "medium",
        timeZone: "UTC",
      }).format(new Date(value))
    : "—";
export const dateTime = (value: string | Date | null | undefined) =>
  value
    ? new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "UTC",
      }).format(new Date(value)) + " UTC"
    : "—";
export const label = (value: string) =>
  value
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/^./, (letter) => letter.toUpperCase());
export const fieldValue = (event: { currentTarget: unknown }) =>
  (event.currentTarget as { value: string }).value;
export const fieldChecked = (event: { currentTarget: unknown }) =>
  (event.currentTarget as { checked: boolean }).checked;

export function DemoBanner({ demo }: { demo: boolean }) {
  return demo ? (
    <s-banner heading="Local preview" tone="info">
      <s-paragraph>
        This is sample store data. Image previews are simulated and plan changes
        create no charges. Prices are draft proposals for review.
      </s-paragraph>
    </s-banner>
  ) : null;
}

export function SubscriptionBanner({
  demo,
  status,
  complimentary,
}: {
  demo: boolean;
  status: string;
  complimentary?: { name: string; endsAt: string | Date } | null;
}) {
  if (complimentary)
    return (
      <s-banner heading="Free custom allowance active" tone="info">
        <s-paragraph>
          {complimentary.name} is available until{" "}
          {dateTime(complimentary.endsAt)}. These images have no extra usage
          charges. Your image limit still applies.{" "}
          <s-link href="/app/plans">View allowance</s-link>
        </s-paragraph>
      </s-banner>
    );
  if (demo || status === "active" || status === "trial") return null;
  return (
    <s-banner heading="Review your subscription" tone="warning">
      <s-paragraph>
        {status === "reconciliation_required"
          ? "A plan change needs a usage review before new images can be generated. Contact support for help."
          : "Your subscription has not been confirmed as active. Review your plan before generating more images."}{" "}
        <s-link href="/app/plans">Review plan</s-link>
      </s-paragraph>
    </s-banner>
  );
}

export function Notice({
  error,
  success,
  fieldErrors,
}: {
  error?: string;
  success?: string;
  fieldErrors?: Record<string, string | undefined>;
}) {
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  if (error)
    return (
      <div role="alert" ref={errorRef} tabIndex={-1}>
        <s-banner heading="Please check the details" tone="critical">
          <s-paragraph>{error}</s-paragraph>
          {fieldErrors ? (
            <s-unordered-list>
              {Object.entries(fieldErrors)
                .filter(([, message]) => Boolean(message))
                .map(([id, message]) => (
                  <s-list-item key={id}>
                    <s-link
                      href={`#${id}`}
                      onClick={() => document.getElementById(id)?.focus()}
                    >
                      {message}
                    </s-link>
                  </s-list-item>
                ))}
            </s-unordered-list>
          ) : null}
        </s-banner>
      </div>
    );
  if (success)
    return (
      <div role="status">
        <s-banner heading="Saved" tone="success">
          <s-paragraph>{success}</s-paragraph>
        </s-banner>
      </div>
    );
  return null;
}

export function Metric({
  title,
  value,
  detail,
}: {
  title: string;
  value: string;
  detail: string;
}) {
  return (
    <s-box
      padding="base"
      borderWidth="base"
      borderRadius="base"
      background="base"
    >
      <s-stack direction="block" gap="small">
        <s-text color="subdued">{title}</s-text>
        <p className="ss-metric-value">{value}</p>
        <s-text color="subdued">{detail}</s-text>
      </s-stack>
    </s-box>
  );
}

export function Metrics({ children }: { children: ReactNode }) {
  return <div className="ss-metrics">{children}</div>;
}

export function StatusBadge({ status }: { status: string }) {
  const tone = [
    "SUCCEEDED",
    "COMPLETED",
    "ACTIVE",
    "RESOLVED",
    "CLOSED",
  ].includes(status.toUpperCase())
    ? "success"
    : ["FAILED", "SUSPENDED", "CANCELLED", "UNINSTALLED"].includes(
          status.toUpperCase(),
        )
      ? "critical"
      : [
            "QUEUED",
            "RUNNING",
            "PROCESSING",
            "PENDING",
            "OPEN",
            "WAITING",
          ].includes(status.toUpperCase())
        ? "info"
        : "neutral";
  return <s-badge tone={tone}>{label(status)}</s-badge>;
}

export function EmptyState({
  title,
  detail,
  href,
  action,
}: {
  title: string;
  detail: string;
  href?: string;
  action?: string;
}) {
  return (
    <div className="ss-empty">
      <s-stack direction="block" gap="base">
        <s-icon type="image" size="base" color="subdued" />
        <s-heading>{title}</s-heading>
        <s-paragraph color="subdued">{detail}</s-paragraph>
        {href && action ? (
          <s-button href={href} variant="secondary">
            {action}
          </s-button>
        ) : null}
      </s-stack>
    </div>
  );
}

export function SubmitButton({
  children,
  variant = "primary",
}: {
  children: ReactNode;
  variant?: "primary" | "secondary";
}) {
  const navigation = useNavigation();
  const busy = navigation.state === "submitting";
  return (
    <s-button
      type="submit"
      variant={variant}
      {...(busy ? { disabled: true, loading: true } : {})}
    >
      {busy ? "Saving…" : children}
    </s-button>
  );
}

export function PeriodUsage({
  used,
  reserved,
  included,
}: {
  used: number;
  reserved: number;
  included: number;
}) {
  const percent = included
    ? Math.min(100, Math.round((used / included) * 100))
    : 0;
  return (
    <s-stack direction="block" gap="base">
      <div className="ss-usage-summary">
        <s-text type="strong">
          {count(used)} of {count(included)} included images
        </s-text>
        <s-text color="subdued">{percent}% used</s-text>
      </div>
      <progress
        className="ss-progress"
        max={Math.max(1, included)}
        value={Math.min(used, Math.max(1, included))}
        aria-label="Included image allowance used"
      />
      <s-paragraph color="subdued">
        {count(reserved)} images are reserved for jobs in progress. Failed
        generations release their reservation and are not billed.
      </s-paragraph>
    </s-stack>
  );
}

export function TicketConversation({
  messages,
  viewer = "merchant",
}: {
  messages: Array<{
    id: string;
    body: string;
    author: string;
    createdAt: Date | string;
  }>;
  viewer?: "merchant" | "operator";
}) {
  return (
    <div className="ss-conversation">
      {messages.map((message) => (
        <article className="ss-message" key={message.id}>
          <div className="ss-message-meta">
            <strong>
              {message.author.toLowerCase() === "merchant"
                ? viewer === "merchant"
                  ? "You · Store team"
                  : "Merchant · Store team"
                : viewer === "operator"
                  ? "Support team"
                  : "Scene Studio support"}
            </strong>
            <time dateTime={new Date(message.createdAt).toISOString()}>
              {dateTime(message.createdAt)}
            </time>
          </div>
          <p>{message.body}</p>
        </article>
      ))}
    </div>
  );
}

export function OperatorNotice({
  error,
  success,
}: {
  error?: string;
  success?: string;
}) {
  return error || success ? (
    <p
      role={error ? "alert" : "status"}
      className={`op-notice ${error ? "op-notice-error" : "op-notice-success"}`}
    >
      {error || success}
    </p>
  ) : null;
}

export function OperatorSubmit({ children }: { children: ReactNode }) {
  const navigation = useNavigation();
  return (
    <button
      className="op-button"
      type="submit"
      disabled={navigation.state === "submitting"}
    >
      {navigation.state === "submitting" ? "Saving…" : children}
    </button>
  );
}

export function OperatorLogout() {
  return (
    <Form method="post" action="/operator/logout">
      <button className="op-button op-button-quiet" type="submit">
        Sign out
      </button>
    </Form>
  );
}
