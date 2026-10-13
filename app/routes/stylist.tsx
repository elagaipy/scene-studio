import { redirect, type LoaderFunctionArgs } from "react-router";
import { isDemo } from "../services/config.server";
import { useEffect } from "react";
export async function loader({ request }: LoaderFunctionArgs) {
  if (
    !isDemo ||
    !["localhost", "127.0.0.1"].includes(new URL(request.url).hostname)
  )
    throw redirect("/app");
  return null;
}
export default function Stylist() {
  useEffect(() => {
    const script = document.createElement("script");
    script.src = "/widget-assets.js";
    document.body.append(script);
    return () => script.remove();
  }, []);
  return (
    <main style={{ maxWidth: 1240, margin: "0 auto", padding: "24px 20px" }}>
      <nav style={{ display: "flex", gap: 20, marginBottom: 30 }}>
        <a href="/app">Merchant dashboard</a>
        <a href="/operator">Operator dashboard</a>
        <strong>Local shopper demo · sample catalog</strong>
      </nav>
      <link rel="stylesheet" href="/widget-assets.css" />
      <div
        className="scene-stylist"
        data-scene-stylist
        data-proxy="/proxy/style"
      >
        <h1>Set your scene</h1>
        <p>Loading your styling workspace…</p>
      </div>
    </main>
  );
}
