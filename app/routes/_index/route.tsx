import type { LoaderFunctionArgs } from "react-router";
import { redirect, Form, useLoaderData } from "react-router";

import { login } from "../../shopify.server";
import { isDemo } from "../../services/config.server";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  if (isDemo && ["localhost", "127.0.0.1"].includes(url.hostname))
    throw redirect("/app");

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export default function App() {
  const { showForm } = useLoaderData<typeof loader>();

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>Scene Studio</h1>
        <p className={styles.text}>
          Help shoppers see your products together in their own space.
        </p>
        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>e.g: my-shop-domain.myshopify.com</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>See the scene</strong>. Select catalog products, upload a
            room photo and create an illustrative styling preview.
          </li>
          <li>
            <strong>Control image usage</strong>. Track successful previews,
            choose a plan and set limits for your store.
          </li>
          <li>
            <strong>Get support</strong>. Contact our team through your in-app
            support inbox.
          </li>
        </ul>
      </div>
    </div>
  );
}
