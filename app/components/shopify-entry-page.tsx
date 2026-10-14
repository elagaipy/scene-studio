import styles from "../styles/public-entry.module.css";
import { PublicFooter } from "./public-page";

export function ShopifyEntryPage({
  listingUrl,
}: {
  listingUrl: string | null;
}) {
  return (
    <main className={styles.page}>
      <div className={styles.content}>
        <span className={styles.eyebrow}>Visual shopping for Shopify</span>
        <h1>Scene Studio</h1>
        <p className={styles.intro}>
          Help shoppers see your products together in their own space.
        </p>

        <section className={styles.access} aria-labelledby="open-scene-studio">
          <h2 id="open-scene-studio">Open Scene Studio</h2>
          <p>
            Already installed? Open your Shopify admin, choose your store, then
            select Scene Studio from Apps.
          </p>
          <div className={styles.actions}>
            <a
              className={styles.primary}
              href="https://admin.shopify.com/"
              target="_top"
            >
              Open Shopify admin
            </a>
            {listingUrl ? (
              <a className={styles.secondary} href={listingUrl} target="_top">
                Install from Shopify App Store
              </a>
            ) : null}
          </div>
          {!listingUrl ? (
            <p className={styles.note}>
              New installations will be available from our Shopify App Store
              listing once it is published.
            </p>
          ) : null}
        </section>

        <ul className={styles.features}>
          <li>
            <h2>See the scene</h2>
            <p>
              Select catalog products, upload a room photo and create an
              illustrative styling preview.
            </p>
          </li>
          <li>
            <h2>Control image usage</h2>
            <p>
              Track successful previews, choose a plan and set limits for your
              store.
            </p>
          </li>
          <li>
            <h2>Get support</h2>
            <p>
              Contact our team through the support inbox inside your installed
              app.
            </p>
          </li>
        </ul>
        <PublicFooter />
      </div>
    </main>
  );
}
