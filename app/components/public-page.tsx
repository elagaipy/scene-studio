import type { ReactNode } from "react";
import type { PublicPageInfo } from "../services/public-info.server";
import styles from "../styles/public-page.module.css";

export function PublicFooter() {
  return (
    <footer className={styles.footer}>
      <span>Scene Studio</span>
      <nav aria-label="Help and policies">
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
        <a href="/support">Support</a>
      </nav>
    </footer>
  );
}

export function PublicPage({
  title,
  intro,
  info,
  children,
}: {
  title: string;
  intro: string;
  info: PublicPageInfo;
  children: ReactNode;
}) {
  return (
    <div className={styles.page}>
      <a href="#main-content" className={styles.skip}>
        Skip to content
      </a>
      <div className={styles.content}>
        <header className={styles.header}>
          <a href="/" className={styles.brand}>
            Scene Studio
          </a>
          <a href="https://admin.shopify.com/" target="_top">
            Open Shopify admin
          </a>
        </header>
        <main id="main-content" className={styles.article}>
          <h1>{title}</h1>
          {!info.available ? (
            <section className={styles.notice} aria-label="Page unavailable">
              <h2>This page is not available yet</h2>
              <p>
                Publisher and contact details are being prepared. If you are a
                shopper, contact the store where you used Scene Studio for
                assistance.
              </p>
              <p>
                Installed merchants can open{" "}
                <a href="/app/support">their support inbox</a> through Shopify.
              </p>
            </section>
          ) : (
            <>
              {info.draft ? (
                <aside className={styles.notice}>
                  <strong>Local draft preview</strong>
                  <p>
                    Publisher and support contact details are pending. This
                    draft needs the publisher’s review before release.
                  </p>
                </aside>
              ) : null}
              <p className={styles.intro}>{intro}</p>
              {children}
            </>
          )}
        </main>
        <PublicFooter />
      </div>
    </div>
  );
}

export function PublisherContact({ info }: { info: PublicPageInfo }) {
  return (
    <p>
      {info.publisherName || "Publisher details pending"}
      {info.supportEmail && info.supportHref ? (
        <>
          {" "}
          · <a href={info.supportHref}>{info.supportEmail}</a>
        </>
      ) : null}
    </p>
  );
}
