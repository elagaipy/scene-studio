import type { ReactNode } from "react";

export type OperatorIconName =
  | "overview"
  | "stores"
  | "images"
  | "support"
  | "shield"
  | "arrow"
  | "menu"
  | "close"
  | "search"
  | "wallet"
  | "clock";

export function OperatorIcon({ name }: { name: OperatorIconName }) {
  const paths: Record<OperatorIconName, ReactNode> = {
    overview: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </>
    ),
    stores: (
      <>
        <path d="m3 9 2-6h14l2 6M4 12v9h16v-9M9 21v-6h6v6" />
        <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
      </>
    ),
    images: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <path d="m21 15-5-5L5 21" />
      </>
    ),
    support: (
      <>
        <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-1 1v-9.5a9 9 0 0 1 18 0Z" />
        <path d="M7 9h10M7 13h7" />
      </>
    ),
    shield: (
      <>
        <path d="m12 3 8 3v6c0 4-3 7-8 9-5-2-8-5-8-9V6l8-3Z" />
        <path d="m8 12 3 3 5-6" />
      </>
    ),
    arrow: (
      <>
        <path d="M5 12h14m-6-6 6 6-6 6" />
      </>
    ),
    menu: (
      <>
        <path d="M4 6h16M4 12h16M4 18h16" />
      </>
    ),
    close: (
      <>
        <path d="m6 6 12 12M6 18 18 6" />
      </>
    ),
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m16 16 5 5" />
      </>
    ),
    wallet: (
      <>
        <path d="M20 7V4H5a2 2 0 0 0 0 4h16v12H5a2 2 0 0 1-2-2V6" />
        <path d="M21 12h-6v4h6" />
      </>
    ),
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

export function OperatorMetric({
  icon,
  title,
  value,
  detail,
  featured = false,
}: {
  icon: OperatorIconName;
  title: string;
  value: string;
  detail: string;
  featured?: boolean;
}) {
  return (
    <div className={`op-metric${featured ? " op-metric-featured" : ""}`}>
      <div className="op-metric-top">
        <p>{title}</p>
        <span className="op-metric-icon">
          <OperatorIcon name={icon} />
        </span>
      </div>
      <strong>{value}</strong>
      <p>{detail}</p>
    </div>
  );
}

export function OperatorEmpty({
  icon,
  title,
  children,
}: {
  icon: OperatorIconName;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="op-empty">
      <span className="op-empty-icon">
        <OperatorIcon name={icon} />
      </span>
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}
