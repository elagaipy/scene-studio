import {
  useLoaderData,
  type LoaderFunctionArgs,
  type HeadersFunction,
} from "react-router";
import { PublicPage, PublisherContact } from "../components/public-page";
import { isDemo } from "../services/config.server";
import { publicPageResponse } from "../services/public-info.server";

export const meta = () => [{ title: "Privacy | Scene Studio" }];
export const headers: HeadersFunction = ({ loaderHeaders }) => loaderHeaders;
export function loader({ request }: LoaderFunctionArgs) {
  return publicPageResponse(request, process.env, isDemo);
}

export default function Privacy() {
  const info = useLoaderData<typeof loader>();
  return (
    <PublicPage
      title="Privacy notice"
      intro="How Scene Studio handles information when merchants and shoppers create product scenes."
      info={info}
    >
      <section aria-labelledby="publisher">
        <h2 id="publisher">Who provides Scene Studio</h2>
        <PublisherContact info={info} />
        <p>
          This notice covers the Scene Studio app and its storefront widget. The
          store where you shop has its own privacy notice covering purchases and
          other store activity.
        </p>
      </section>
      <section aria-labelledby="data">
        <h2 id="data">Information we use</h2>
        <ul>
          <li>
            <strong>Store and account information:</strong> the Shopify store
            name, domain and identifier, app installation credentials, plan and
            subscription status, image limits and settings. Shopify session
            records can include staff account information supplied during
            authentication.
          </li>
          <li>
            <strong>Scene requests:</strong> your description, styling choices,
            approximate dimensions, selected products, optional uploaded photo
            and the resulting preview. Photos are optional and require
            confirmation that you have permission to upload them and allow
            processing by the AI provider named beside the photo consent.
          </li>
          <li>
            <strong>Service records:</strong> generation status, timestamps,
            usage totals, billing references, support tickets and replies, and
            security or administrative activity.
          </li>
        </ul>
        <p>
          We use this information to generate scenes, provide account access and
          support, enforce limits, prevent abuse and report billable usage. The
          widget does not ask for a shopper’s name or email, or link a preview
          to a Shopify customer account. Avoid including personal documents,
          sensitive information or photos of people in scene requests.
        </p>
      </section>
      <section aria-labelledby="sharing">
        <h2 id="sharing">Who processes or can see it</h2>
        <p>
          The active AI provider (OpenAI or Google Gemini, shown in the widget)
          receives the scene description, selected product details and images,
          and any uploaded photo needed for generation. Shopify provides store
          authentication, product data and app billing. Our hosting services
          store and process the app’s records and private files.
        </p>
        <p>
          Authorized staff of the store can see its generation activity and
          available generated previews. The app operator can manage accounts,
          usage and support tickets. Original shopper photos are not offered as
          a merchant gallery.
        </p>
        <p>
          OpenAI states that API data is not used to train models by default.
          Its abuse-monitoring records may retain content for up to 30 days,
          with longer retention in some legal or safety cases. Scene Studio’s
          short preview lifetime does not change OpenAI’s retention, and this
          app does not promise Zero Data Retention. See{" "}
          <a
            href="https://developers.openai.com/api/docs/guides/your-data"
            target="_blank"
            rel="noreferrer"
          >
            OpenAI’s data controls
          </a>
          .
        </p>
        <p>
          When Google Gemini is selected, Scene Studio requires the operator to
          use a Google Cloud project with billing enabled. Under Google’s paid
          API terms, submitted content and responses are not used to improve its
          products. Google may retain prompts, context and outputs for abuse
          monitoring for 55 days, with authorized review of flagged material.
          Scene Studio’s preview expiry does not delete provider records or
          guarantee Zero Data Retention. See{" "}
          <a
            href="https://ai.google.dev/gemini-api/terms"
            target="_blank"
            rel="noreferrer"
          >
            Google’s API data terms
          </a>{" "}
          and{" "}
          <a
            href="https://ai.google.dev/gemini-api/docs/usage-policies"
            target="_blank"
            rel="noreferrer"
          >
            abuse-monitoring policy
          </a>
          .
        </p>
      </section>
      <section aria-labelledby="retention">
        <h2 id="retention">Preview access and retention</h2>
        <p>
          Access to a preview expires 15 minutes after its request. Original
          uploads are scheduled for deletion after processing. Expiry cleanup
          removes remaining image files and redacts the saved prompt and
          product-selection input. Cleanup runs in the background; a processing
          delay or service outage can delay physical deletion. Saving a preview
          to your device creates your own copy. The merchant can review retained
          request details, selected products, consent and temporary images in
          their authenticated Scene Studio dashboard. This does not extend the
          retention period.
        </p>
        <p>
          Job status and usage counts remain after image expiry. Store settings,
          billing references, support conversations and administrative records
          remain while the account is maintained; they have no automatic
          age-based deletion in the app.
        </p>
        <p>
          Uninstalling removes app access, stored Shopify sessions and the
          store’s image files. Shopify’s later store-erasure request deletes the
          app’s store-linked database records. A minimal webhook delivery record
          may remain to prevent duplicate processing. Provider records and
          hosting logs or backups have separate retention and are not erased by
          preview expiry.
        </p>
      </section>
      <section aria-labelledby="sessions">
        <h2 id="sessions">Sessions and security</h2>
        <p>
          Scene Studio uses Shopify authentication, temporary signed preview
          access and request identifiers, and rate-limit counters. The operator
          dashboard uses a necessary sign-in cookie. Image files are kept in
          private storage and retrieved through access checks. The app does not
          add advertising analytics or marketing cookies; Shopify and the store
          may use their own technologies.
        </p>
      </section>
      <section aria-labelledby="requests">
        <h2 id="requests">Privacy questions and requests</h2>
        <p>
          Contact the publisher below about access, correction or deletion of
          your information. Merchants can also use{" "}
          <a href="/app/support">the app’s support inbox</a>. Shoppers should
          include the store address, approximate request time and any request
          reference, without sending the original photo again. Because previews
          are not linked to customer accounts, a customer email alone may not
          identify a scene request. We may need information to verify the
          request and locate a record.
        </p>
        <PublisherContact info={info} />
      </section>
    </PublicPage>
  );
}
