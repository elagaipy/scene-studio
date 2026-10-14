import {
  useLoaderData,
  type LoaderFunctionArgs,
  type HeadersFunction,
} from "react-router";
import { PublicPage, PublisherContact } from "../components/public-page";
import { isDemo } from "../services/config.server";
import { publicPageResponse } from "../services/public-info.server";

export const meta = () => [{ title: "Support | Scene Studio" }];
export const headers: HeadersFunction = ({ loaderHeaders }) => loaderHeaders;
export function loader({ request }: LoaderFunctionArgs) {
  return publicPageResponse(request, process.env, isDemo);
}

export default function Support() {
  const info = useLoaderData<typeof loader>();
  return (
    <PublicPage
      title="Support"
      intro="Get help with setup, image generation, usage, billing or privacy."
      info={info}
    >
      <section aria-labelledby="merchant-support">
        <h2 id="merchant-support">For merchants</h2>
        <p>
          Open Scene Studio from Apps in your Shopify admin, then choose
          Support. Create a ticket or continue an existing conversation. Your
          ticket and replies stay in the app’s support inbox.
        </p>
        <p>
          <a href="/app/support">Open your support inbox</a> ·{" "}
          <a href="https://admin.shopify.com/" target="_top">
            Open Shopify admin
          </a>
        </p>
        <p>
          Include your store address, what you were doing, the approximate time
          and any error message or request reference. For theme issues, include
          the theme name and whether the issue occurs on mobile or desktop.
          Never send API keys, passwords or payment card details.
        </p>
      </section>
      <section aria-labelledby="public-contact">
        <h2 id="public-contact">Contact the publisher</h2>
        <PublisherContact info={info} />
        <p>
          Use this contact if you cannot access the app, want to ask about
          installation, or need to make a privacy request. An email does not
          automatically create an in-app ticket.
        </p>
      </section>
      <section aria-labelledby="shopper-support">
        <h2 id="shopper-support">For shoppers</h2>
        <p>
          Contact the store for product availability, orders, payments, delivery
          or returns. For a Scene Studio privacy question, contact the publisher
          with the store address and approximate preview time. Do not attach
          your original photo unless it is specifically needed and you choose to
          provide it.
        </p>
      </section>
      <section aria-labelledby="quick-help">
        <h2 id="quick-help">Quick checks</h2>
        <ul>
          <li>
            <strong>The block does not appear:</strong> add and save the Scene
            Studio app block in a compatible Shopify theme, then enable
            storefront generation in the app’s settings.
          </li>
          <li>
            <strong>Generation is unavailable:</strong> review your active plan,
            image limit and additional usage budget in the app.
          </li>
          <li>
            <strong>A preview expired:</strong> preview access lasts 15 minutes
            from the request. Creating a new successful image uses another image
            unit.
          </li>
          <li>
            <strong>A ticket has a reply:</strong> return to Support inside
            Scene Studio to read it and respond.
          </li>
        </ul>
        <p>
          Read our <a href="/privacy">privacy notice</a> and{" "}
          <a href="/terms">terms of use</a> for more information.
        </p>
      </section>
    </PublicPage>
  );
}
