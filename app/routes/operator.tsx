import { useState, useSyncExternalStore } from "react";
import { Link, Outlet, useLoaderData, useLocation } from "react-router";
import type { LoaderFunctionArgs } from "react-router";
import { requireOperator } from "../services/access.server";
import { dashboardLinks, OperatorLogout } from "../components/dashboard-ui";
import { OperatorIcon, type OperatorIconName } from "../components/operator-ui";
import operatorStyles from "../styles/operator.css?url";

export const links = () => [
  ...dashboardLinks(),
  { rel: "stylesheet", href: operatorStyles },
];
export async function loader({ request }: LoaderFunctionArgs) {
  return requireOperator(request);
}

const subscribeToHydration = () => () => {};
const clientHydrationSnapshot = () => true;
const serverHydrationSnapshot = () => false;

export default function OperatorLayout() {
  const { demo, actor } = useLoaderData<typeof loader>();
  const { pathname, hash: locationHash } = useLocation();
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    clientHydrationSnapshot,
    serverHydrationSnapshot,
  );
  // URL fragments never reach SSR. Use the same initial navigation state on
  // both sides, then select the requested section after hydration completes.
  const hash = hydrated ? locationHash : "";
  const [menuOpen, setMenuOpen] = useState(false);
  const navigation: Array<{
    label: string;
    to: string;
    icon: OperatorIconName;
    active: boolean;
  }> = [
    {
      label: "Overview",
      to: "/operator",
      icon: "overview",
      active: pathname === "/operator" && !hash,
    },
    {
      label: "Merchants",
      to: "/operator#merchants",
      icon: "stores",
      active:
        pathname.startsWith("/operator/shops/") ||
        (pathname === "/operator" && hash === "#merchants"),
    },
    {
      label: "Custom plans",
      to: "/operator/plans",
      icon: "wallet",
      active: pathname.startsWith("/operator/plans"),
    },
    {
      label: "Image usage",
      to: "/operator#image-usage",
      icon: "images",
      active: pathname === "/operator" && hash === "#image-usage",
    },
    {
      label: "Support",
      to: "/operator#support-queue",
      icon: "support",
      active:
        pathname.startsWith("/operator/tickets/") ||
        (pathname === "/operator" && hash === "#support-queue"),
    },
    {
      label: "AI settings",
      to: "/operator/ai",
      icon: "images",
      active: pathname.startsWith("/operator/ai"),
    },
    {
      label: "Security",
      to: "/operator/security",
      icon: "shield",
      active: pathname.startsWith("/operator/security"),
    },
  ];
  const currentPage =
    navigation.find((item) => item.active)?.label || "Administration";
  return (
    <div className="op-shell op-workspace">
      <a className="op-skip" href="#operator-main">
        Skip to content
      </a>
      <aside className="op-sidebar">
        <div className="op-sidebar-top">
          <Link
            className="op-sidebar-brand"
            to="/operator"
            onClick={() => setMenuOpen(false)}
          >
            <img
              src="/brand/scene-studio-icon.png"
              width="42"
              height="42"
              alt=""
            />
            <span>
              Scene Studio<small>Administration</small>
            </span>
          </Link>
          <button
            className="op-menu-toggle"
            type="button"
            aria-expanded={menuOpen}
            aria-controls="operator-navigation"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <OperatorIcon name={menuOpen ? "close" : "menu"} />
            <span>{menuOpen ? "Close menu" : "Menu"}</span>
          </button>
        </div>
        <div
          className={`op-sidebar-content${menuOpen ? " is-open" : ""}`}
          id="operator-navigation"
        >
          <p className="op-nav-label">Workspace</p>
          <nav className="op-sidebar-nav" aria-label="Admin navigation">
            {navigation.map((item) => (
              <Link
                key={item.label}
                to={item.to}
                className={item.active ? "is-active" : undefined}
                aria-current={
                  item.active
                    ? item.to.includes("#")
                      ? "location"
                      : "page"
                    : undefined
                }
                onClick={() => setMenuOpen(false)}
              >
                <OperatorIcon name={item.icon} />
                <span>{item.label}</span>
                {item.active ? (
                  <span className="op-nav-indicator" aria-hidden="true" />
                ) : null}
              </Link>
            ))}
          </nav>
          <div className="op-sidebar-bottom">
            <div className="op-sidebar-note">
              <OperatorIcon name="shield" />
              <p>
                Your admin workspace
                <small>
                  Manage stores, review usage, and support your merchants.
                </small>
              </p>
            </div>
            <div className="op-identity">
              <span className="op-avatar" aria-hidden="true">
                {actor.slice(0, 1).toUpperCase()}
              </span>
              <span>
                {demo ? "Preview account" : actor}
                <small>{demo ? "Sample data" : "Administrator"}</small>
              </span>
            </div>
          </div>
        </div>
      </aside>
      <div className="op-workspace-body">
        <header className="op-topbar">
          <div className="op-topbar-location">
            <span>Admin workspace</span>
            <span aria-hidden="true">/</span>
            <strong>{currentPage}</strong>
          </div>
          <div className="op-header-actions">
            {demo ? (
              <Link className="op-button op-button-quiet" to="/app">
                Merchant preview
              </Link>
            ) : (
              <>
                <a
                  className="op-website-link"
                  href="/"
                  target="_blank"
                  rel="noreferrer"
                >
                  View website
                  <OperatorIcon name="arrow" />
                </a>
                <OperatorLogout />
              </>
            )}
          </div>
        </header>
        <main className="op-main" id="operator-main" tabIndex={-1}>
          {demo ? (
            <p className="op-notice" role="status">
              Local preview only. Plan prices are draft proposals, generations
              are simulated, and no payment is collected.
            </p>
          ) : null}
          <Outlet />
        </main>
        <footer className="op-workspace-footer">
          <span>Scene Studio</span>
          <span>Merchant operations, in one place.</span>
        </footer>
      </div>
    </div>
  );
}
