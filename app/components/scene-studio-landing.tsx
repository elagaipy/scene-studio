import type { ReactNode } from "react";
import { PublicFooter } from "./public-page";
import styles from "../styles/scene-studio-landing.module.css";

const journey = [
  {
    number: "01",
    title: "Pick the pieces",
    body: "Shoppers explore your catalog and bring their favorite products together in one selection.",
    icon: "products",
  },
  {
    number: "02",
    title: "Make it personal",
    body: "They can add a photo of their space, with permission, or start with a styling preset.",
    icon: "room",
  },
  {
    number: "03",
    title: "Picture a possibility",
    body: "An illustrative AI scene helps them explore how their selection might feel together.",
    icon: "scene",
  },
  {
    number: "04",
    title: "Keep shopping",
    body: "Selected product variants can go straight to the cart. The store stays in charge of checkout.",
    icon: "cart",
  },
] as const;

const questions = [
  {
    question: "What does Scene Studio do?",
    answer:
      "Scene Studio adds a visual shopping experience to a Shopify storefront. Shoppers select catalog products, choose a style, optionally upload a room or table photo, and create an illustrative AI preview. They can then add the selected product variants to the cart.",
  },
  {
    question: "Is the preview an exact representation of my products?",
    answer:
      "No. The preview is an AI-generated illustration for inspiration. Product appearance, colors, proportions, and placement can vary. Shoppers should use your product descriptions and measurements to make a purchase decision.",
  },
  {
    question: "Can shoppers use their own photo?",
    answer:
      "Yes, a photo is optional. Shoppers must confirm that they have permission to upload it and allow processing by the AI provider identified in the widget. Uploaded photos and generated previews are temporary; see our privacy policy for how files and usage records are handled.",
  },
  {
    question: "How do I control image usage?",
    answer:
      "The merchant dashboard tracks successful generations and requests in progress. You can set a maximum image count, control whether extra usage is allowed, and choose an extra usage budget. Shopper previews and merchant tests share the same store allowance.",
  },
  {
    question: "Can I make the widget fit my storefront?",
    answer:
      "The shopper experience is added through a Shopify theme app block. You can adjust colors, typography, layout, spacing, headings, and button copy in the theme editor, and enable or pause new shopper generations from the app.",
  },
  {
    question: "When can I install it, and what does it cost?",
    answer:
      "Public launch plans and pricing are being finalized. New public installations will be available through the Shopify App Store listing once it is published. Shopify shows subscription prices and usage rates for approval before paid usage.",
  },
];

function Arrow({ diagonal = false }: { diagonal?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
      focusable="false"
    >
      {diagonal ? (
        <path d="M6 18 18 6M6 6h12v12" />
      ) : (
        <path d="M4 12h15m-6-6 6 6-6 6" />
      )}
    </svg>
  );
}

function FeatureIcon({
  kind,
}: {
  kind:
    "products" | "room" | "scene" | "cart" | "theme" | "controls" | "support";
}) {
  const paths: Record<typeof kind, ReactNode> = {
    products: (
      <>
        <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
        <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
      </>
    ),
    room: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M7 16h10M8 16v-4h8v4M9 20v-4m6 4v-4M7 8h3" />
      </>
    ),
    scene: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="m3 16 6-6 7 7 3-3 2 2" />
        <circle cx="16" cy="9" r="1.5" />
      </>
    ),
    cart: (
      <>
        <path d="M3 4h2l3 12h11l2-8H6M9 20h.01M18 20h.01" />
        <circle cx="9" cy="20" r="1" />
        <circle cx="18" cy="20" r="1" />
      </>
    ),
    theme: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M3 9h18M9 9v12M6 6h.01" />
      </>
    ),
    controls: (
      <>
        <path d="M5 3v4m0 4v10M12 3v10m0 4v4M19 3v4m0 4v10" />
        <circle cx="5" cy="9" r="2" />
        <circle cx="12" cy="15" r="2" />
        <circle cx="19" cy="9" r="2" />
      </>
    ),
    support: (
      <>
        <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l1.5-4A8.5 8.5 0 1 1 21 11.5Z" />
        <path d="M8 10h8M8 14h5" />
      </>
    ),
  };
  return (
    <svg
      viewBox="0 0 24 24"
      width="28"
      height="28"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[kind]}
    </svg>
  );
}

export function SceneStudioLanding({
  listingUrl,
}: {
  listingUrl: string | null;
}) {
  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#main-content">
        Skip to content
      </a>
      <header className={styles.header}>
        <a className={styles.brand} href="/" aria-label="Scene Studio home">
          <img
            src="/brand/scene-studio-icon.png"
            alt=""
            width={38}
            height={38}
          />
          <span>Scene Studio</span>
        </a>
        <nav className={styles.navigation} aria-label="Main navigation">
          <a href="#how-it-works">How it works</a>
          <a href="#for-your-store">For your store</a>
          <a href="#questions">FAQs</a>
        </nav>
        <a
          className={styles.adminLink}
          href="https://admin.shopify.com/"
          target="_top"
        >
          Open app <Arrow diagonal />
        </a>
      </header>
      <main id="main-content">
        <section className={styles.hero} aria-labelledby="hero-heading">
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>
              <span aria-hidden="true" />
              Visual shopping for Shopify
            </p>
            <h1 id="hero-heading">
              Let shoppers picture it.<em>In their own space.</em>
            </h1>
            <p className={styles.heroDescription}>
              Your products. Their point of view. Help shoppers bring pieces
              together and explore a scene that feels personal, before they add
              to cart.
            </p>
            <div className={styles.heroActions}>
              <a className={styles.primaryButton} href="/demo">
                Explore the demo <Arrow />
              </a>
              <a className={styles.textLink} href="#how-it-works">
                See how it works <span aria-hidden="true">↓</span>
              </a>
            </div>
            <p className={styles.heroNote}>
              Made for home, décor, and tabletop brands.
            </p>
            <div className={styles.heroDetail}>
              <span className={styles.detailLine} aria-hidden="true" />
              <p>
                A little imagination.
                <br />
                <strong>A more considered shopping experience.</strong>
              </p>
            </div>
          </div>
          <figure className={styles.heroVisual}>
            <div className={styles.imageFrame}>
              <img
                className={styles.heroImage}
                src="/brand/scene-studio-hero.webp"
                alt="A thoughtfully styled living space with warm natural light, sculptural décor, and a table arranged with considered details."
                width={1536}
                height={1024}
                fetchPriority="high"
                decoding="async"
              />
              <span className={styles.imageTag}>
                From pieces to possibilities
              </span>
            </div>
            <figcaption>
              An illustrative interior. Not an app-generated product preview.
            </figcaption>
          </figure>
        </section>
        <section
          className={styles.introBand}
          aria-label="A personal visual shopping experience"
        >
          <p>
            Start with your catalog.
            <br />
            <em>Bring it into their world.</em>
          </p>
          <div>
            <span>
              <FeatureIcon kind="products" />
              Real catalog selections
            </span>
            <span>
              <FeatureIcon kind="room" />
              An optional personal photo
            </span>
            <span>
              <FeatureIcon kind="scene" />
              An illustrative AI scene
            </span>
          </div>
        </section>
        <section
          className={styles.journeySection}
          id="how-it-works"
          aria-labelledby="journey-heading"
        >
          <div className={styles.sectionHeading}>
            <p className={styles.eyebrow}>A natural next step</p>
            <h2 id="journey-heading">
              From a product they like
              <br />
              to a scene they can imagine.
            </h2>
            <p>
              The experience stays close to the shopping journey: choose,
              explore, and keep going.
            </p>
          </div>
          <ol className={styles.journey}>
            {journey.map((step) => (
              <li key={step.number}>
                <div className={styles.stepTop}>
                  <span>{step.number}</span>
                  <FeatureIcon kind={step.icon} />
                </div>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </li>
            ))}
          </ol>
          <div className={styles.previewNote}>
            <span aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                focusable="false"
              >
                <path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3Z" />
              </svg>
            </span>
            <p>
              Inspiration, with perspective. AI previews are illustrative;
              shoppers should check product details for exact colors, sizes, and
              materials.
            </p>
          </div>
        </section>
        <section
          className={styles.merchantSection}
          id="for-your-store"
          aria-labelledby="merchant-heading"
        >
          <div className={styles.merchantCopy}>
            <p className={styles.eyebrow}>For the store behind the scene</p>
            <h2 id="merchant-heading">
              Room to imagine.
              <br />
              <em>Boundaries you choose.</em>
            </h2>
            <p>
              A visual experience for shoppers, with practical controls for the
              people running the store.
            </p>
            <a
              className={styles.lightButton}
              href="https://admin.shopify.com/"
              target="_top"
            >
              Open your installed app <Arrow diagonal />
            </a>
            <p className={styles.installedNote}>
              Choose your store in Shopify admin, then open Scene Studio from
              Apps.
            </p>
          </div>
          <div className={styles.merchantFeatures}>
            <article>
              <span className={styles.featureIcon}>
                <FeatureIcon kind="theme" />
              </span>
              <div>
                <h3>Fits into your storefront</h3>
                <p>
                  Add the theme app block where it belongs. Customize its
                  colors, layout, spacing, and copy in your theme editor.
                </p>
              </div>
            </article>
            <article>
              <span className={styles.featureIcon}>
                <FeatureIcon kind="controls" />
              </span>
              <div>
                <h3>Usage you can see and control</h3>
                <p>
                  Track successful generations and requests in progress. Set
                  image limits, extra usage permissions, and an extra usage
                  budget.
                </p>
              </div>
            </article>
            <article>
              <span className={styles.featureIcon}>
                <FeatureIcon kind="support" />
              </span>
              <div>
                <h3>A place to get help</h3>
                <p>
                  Keep setup questions, billing queries, and replies together in
                  the support inbox inside your installed app.
                </p>
              </div>
            </article>
          </div>
        </section>
        <section
          className={styles.availability}
          aria-labelledby="availability-heading"
        >
          <div>
            <p className={styles.eyebrow}>The next chapter</p>
            <h2 id="availability-heading">
              {listingUrl
                ? "Bring Scene Studio to your store."
                : "A new way to see what belongs."}
            </h2>
            <p>
              {listingUrl
                ? "View the Shopify listing for current installation details. Installed merchants can access the app through Shopify admin."
                : "Scene Studio is being prepared for a public launch. New public installations will be available through the Shopify App Store listing once it is published."}
            </p>
            <p className={styles.availabilityNote}>
              Public plans and pricing are being finalized. Subscription prices
              and usage rates are shown in Shopify before approval.
            </p>
          </div>
          <div className={styles.availabilityActions}>
            <a
              className={styles.primaryButton}
              href={listingUrl || "/demo"}
              {...(listingUrl ? { target: "_top" } : {})}
            >
              {listingUrl ? "View Shopify listing" : "Explore the demo"}
              <Arrow diagonal={Boolean(listingUrl)} />
            </a>
            <a className={styles.textLink} href="/support">
              Have a question? <Arrow />
            </a>
          </div>
        </section>
        <section
          className={styles.faqSection}
          id="questions"
          aria-labelledby="faq-heading"
        >
          <div className={styles.faqHeading}>
            <p className={styles.eyebrow}>A few good questions</p>
            <h2 id="faq-heading">
              Before you
              <br />
              <em>picture it.</em>
            </h2>
            <p>
              More to ask?
              <br />
              <a className={styles.textLink} href="/support">
                Visit support <Arrow />
              </a>
            </p>
          </div>
          <div className={styles.questions}>
            {questions.map((item) => (
              <details key={item.question}>
                <summary>
                  {item.question}
                  <svg
                    viewBox="0 0 24 24"
                    width="20"
                    height="20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path d="M4 12h16M12 4v16" />
                  </svg>
                </summary>
                <p>{item.answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <div className={styles.footerWrap}>
        <PublicFooter />
      </div>
    </div>
  );
}
