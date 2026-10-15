import { redirect, type LoaderFunctionArgs } from "react-router";
import { isDemo } from "../services/config.server";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import previewStyles from "../styles/widget-preview.css?url";

export const links = () => [{ rel: "stylesheet", href: previewStyles }];
export async function loader({ request }: LoaderFunctionArgs) {
  if (
    !isDemo ||
    !["localhost", "127.0.0.1"].includes(new URL(request.url).hostname)
  )
    throw redirect("/app");
  return null;
}
export default function Stylist() {
  const widget = useRef<HTMLDivElement>(null);
  const [appearance, setAppearance] = useState("theme");
  const [layout, setLayout] = useState("split");
  const [heading, setHeading] = useState("Set your scene");
  const [description, setDescription] = useState(
    "Find your pieces. See them together. Bring your selection home.",
  );
  const [buttonLabel, setButtonLabel] = useState("Generate a preview");
  const [radius, setRadius] = useState(16);
  const [padding, setPadding] = useState(24);
  const [gap, setGap] = useState(24);
  const [maxWidth, setMaxWidth] = useState(1280);
  const [hideBranding, setHideBranding] = useState(false);
  const [colors, setColors] = useState({
    background: "#f8f6f1",
    ink: "#26332e",
    surface: "#ffffff",
    accent: "#334b3d",
    "button-text": "#ffffff",
    line: "#b0b7b2",
  });
  useEffect(() => {
    const script = document.createElement("script");
    script.src = "/widget-assets.js";
    script.async = true;
    document.body.append(script);
    const root = widget.current;
    return () => {
      root?.dispatchEvent(new CustomEvent("scene:destroy"));
      script.remove();
    };
  }, []);
  useEffect(() => {
    const root = widget.current;
    if (!root) return;
    root.dispatchEvent(new CustomEvent("scene:appearance"));
  }, [heading, description, buttonLabel, hideBranding, appearance, layout]);

  const widgetStyle = {
    "--scene-radius": `${radius}px`,
    "--scene-padding": `${padding}px`,
    "--scene-gap": `${gap}px`,
    "--scene-max-width": `${maxWidth}px`,
    ...(appearance === "custom"
      ? Object.fromEntries(
          Object.entries(colors).map(([key, value]) => [
            `--scene-${key}`,
            value,
          ]),
        )
      : {}),
  } as CSSProperties;

  return (
    <main className="widget-preview-page">
      <nav className="widget-preview-nav" aria-label="Demo workspaces">
        <a href="/app">Merchant dashboard</a>
        <a href="/operator">Operator dashboard</a>
        <strong>Local shopper demo · sample catalog</strong>
      </nav>
      <header className="widget-preview-header">
        <h1>Make it feel like your store</h1>
        <p>
          Try the block’s appearance below. These changes are a local preview;
          save your storefront design in Shopify → Online Store → Themes →
          Customize → Scene Studio block.
        </p>
      </header>
      <details className="widget-preview-controls" open>
        <summary>Appearance controls</summary>
        <div className="widget-preview-fields">
          <label>
            Color style
            <select
              value={appearance}
              onChange={(event) => setAppearance(event.target.value)}
            >
              <option value="theme">Use theme colors</option>
              <option value="custom">Custom colors</option>
            </select>
          </label>
          <label>
            Layout
            <select
              value={layout}
              onChange={(event) => setLayout(event.target.value)}
            >
              <option value="split">Side by side</option>
              <option value="stacked">Stacked</option>
            </select>
          </label>
          <label>
            Heading
            <input
              value={heading}
              maxLength={100}
              onChange={(event) => setHeading(event.target.value)}
            />
          </label>
          <label>
            Preview button label
            <input
              value={buttonLabel}
              maxLength={60}
              onChange={(event) => setButtonLabel(event.target.value)}
            />
          </label>
          <label className="widget-preview-wide">
            Description
            <input
              value={description}
              maxLength={240}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          {[
            {
              label: "Corners",
              value: radius,
              set: setRadius,
              max: 32,
              min: 0,
              step: 2,
            },
            {
              label: "Padding",
              value: padding,
              set: setPadding,
              max: 48,
              min: 0,
              step: 4,
            },
            {
              label: "Spacing",
              value: gap,
              set: setGap,
              max: 40,
              min: 12,
              step: 4,
            },
            {
              label: "Maximum width",
              value: maxWidth,
              set: setMaxWidth,
              max: 1600,
              min: 600,
              step: 40,
            },
          ].map((control) => (
            <label key={control.label}>
              {control.label} · {control.value}px
              <input
                type="range"
                min={control.min}
                max={control.max}
                step={control.step}
                value={control.value}
                onChange={(event) => control.set(Number(event.target.value))}
              />
            </label>
          ))}
          {appearance === "custom" &&
            Object.entries(colors).map(([key, value]) => (
              <label key={key}>
                {
                  {
                    background: "Background",
                    ink: "Text",
                    surface: "Cards",
                    accent: "Buttons",
                    "button-text": "Button text",
                    line: "Borders",
                  }[key]
                }
                <input
                  type="color"
                  value={value}
                  onChange={(event) =>
                    setColors((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                />
              </label>
            ))}
        </div>
        <label className="widget-preview-checkbox">
          <input
            type="checkbox"
            checked={hideBranding}
            onChange={(event) => setHideBranding(event.target.checked)}
          />
          Hide “Powered by Scene Studio” (paid plans only)
        </label>
        <p className="widget-preview-help">
          The free trial keeps the credit visible. Use Plans in the merchant
          dashboard to try a different demo plan. Check text contrast when
          choosing custom colors.
        </p>
      </details>
      <link rel="stylesheet" href="/widget-assets.css" />
      <div
        ref={widget}
        style={widgetStyle}
        className="scene-stylist"
        data-scene-stylist
        data-store-name="Demo Home & Living"
        data-proxy="/proxy/style"
        data-runtime-url="/widget-runtime.js"
        data-cart-root="/"
        data-heading={heading}
        data-description={description}
        data-button-label={buttonLabel}
        data-appearance={appearance}
        data-layout={layout}
        data-hide-branding={String(hideBranding)}
      >
        <h2>Set your scene</h2>
        <p>Loading your styling workspace…</p>
        <p className="scene-branding" data-scene-branding>
          <a
            href="https://scene-studio.online/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Powered by Scene Studio"
            title="Powered by Scene Studio"
          >
            <img
              src="/brand/scene-studio-icon.png"
              alt=""
              width="24"
              height="24"
              loading="lazy"
            />
          </a>
        </p>
      </div>
    </main>
  );
}
