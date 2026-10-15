import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { gzipSync } from "node:zlib";
import vm from "node:vm";
import test from "node:test";

const source = readFileSync(
  new URL(
    "../extensions/scene-stylist/assets/scene-stylist.js",
    import.meta.url,
  ),
  "utf8",
);
type Listener = (event: { target: Element; preventDefault(): void }) => void;
const runtimeSource = readFileSync(
  new URL(
    "../extensions/scene-stylist/assets/scene-stylist-runtime.js",
    import.meta.url,
  ),
  "utf8",
);

class Element {
  children: Element[] = [];
  parentElement: Element | null = null;
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  listeners = new Map<string, Set<Listener>>();
  className = "";
  textContent = "";
  id = "";
  value = "";
  disabled = false;
  hidden = false;
  files: File[] = [];
  checked = false;
  isConnected = true;
  onload?: () => void;
  style = {
    values: new Map<string, string>(),
    setProperty(name: string, value: string) {
      this.values.set(name, value);
    },
  };
  constructor(public tagName: string) {}
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
    if (name === "id") this.id = value;
    if (name === "value") this.value = value;
    if (name === "disabled") this.disabled = true;
    if (name.startsWith("data-"))
      this.dataset[
        name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      ] = value;
  }
  append(...children: (Element | string)[]) {
    for (const child of children) {
      if (typeof child === "string") {
        this.textContent += child;
        continue;
      }
      if (child.tagName === "fragment") {
        this.append(...child.children);
        continue;
      }
      child.parentElement = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children: (Element | string)[]) {
    this.children = [];
    this.textContent = "";
    this.append(...children);
  }
  remove() {
    if (this.parentElement)
      this.parentElement.children = this.parentElement.children.filter(
        (child) => child !== this,
      );
    this.isConnected = false;
  }
  matches(selector: string) {
    if (selector.startsWith("."))
      return this.className.split(" ").includes(selector.slice(1));
    if (selector.startsWith("["))
      return (
        selector.slice(1, -1) in this.attributes ||
        (selector === "[data-scene-stylist]" && "sceneStylist" in this.dataset)
      );
    return this.tagName === selector;
  }
  querySelectorAll(selector: string): Element[] {
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0] || null;
  }
  classList = {
    toggle: (name: string, enabled: boolean) => {
      this.className = this.className
        .split(" ")
        .filter((entry) => entry !== name)
        .concat(enabled ? [name] : [])
        .join(" ");
    },
  };
  addEventListener(
    type: string,
    listener: Listener,
    options?: { signal?: AbortSignal },
  ) {
    if (options?.signal?.aborted) return;
    const entries = this.listeners.get(type) || new Set();
    entries.add(listener);
    this.listeners.set(type, entries);
    options?.signal?.addEventListener("abort", () => entries.delete(listener), {
      once: true,
    });
  }
  dispatch(type: string, target: Element = this) {
    for (const listener of this.listeners.get(type) || [])
      listener({ target, preventDefault() {} });
  }
  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener);
  }
}

const catalog = {
  currency: "USD",
  products: [
    {
      title: "Vase",
      handle: "vase",
      variants: [
        {
          id: "gid://shopify/ProductVariant/1",
          title: "White",
          price: "10.00",
          available: true,
        },
      ],
    },
  ],
  pageInfo: { endCursor: null, hasNextPage: false },
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const settle = async () => {
  for (let i = 0; i < 5; i++)
    await new Promise((resolve) => setImmediate(resolve));
};

function harness(
  branding: { required: boolean; url: string | null },
  override?: (
    url: string,
    options: RequestInit,
  ) => Promise<Response> | undefined,
) {
  const document = new Element("document") as Element & {
    readyState: string;
    documentElement: { lang: string };
    createElement(tag: string): Element;
    createDocumentFragment(): Element;
    hidden: boolean;
    head: Element;
  };
  Object.assign(document, {
    readyState: "complete",
    documentElement: { lang: "en" },
    createElement: (tag: string) => new Element(tag),
    createDocumentFragment: () => new Element("fragment"),
    hidden: false,
    head: new Element("head"),
  });
  const root = new Element("section");
  root.dataset = {
    sceneStylist: "",
    hideBranding: "true",
    cartRoot: "/fr/",
    runtimeUrl: "/widget-runtime.js",
  };
  document.append(root);
  const requests: { url: string; options: RequestInit }[] = [];
  let now = Date.now();
  let timerId = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  class Clock extends Date {
    static now() {
      return now;
    }
  }
  const window: Record<string, unknown> = {};
  const context = vm.createContext({
    window,
    document,
    crypto: webcrypto,
    AbortController,
    AbortSignal,
    URLSearchParams,
    FormData,
    Intl,
    Map,
    Date: Clock,
    setTimeout: (callback: () => void, delay: number) => {
      const id = ++timerId;
      timers.set(id, { at: now + delay, callback });
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
    getComputedStyle: () => ({
      color: "rgb(20, 20, 20)",
      backgroundColor: "rgb(255, 255, 255)",
    }),
    fetch: async (url: string, options: RequestInit) => {
      requests.push({ url, options });
      const handled = override?.(url, options);
      if (handled) return handled;
      if (url.includes("intent=session"))
        return json({ token: "local-test-token", demo: false, branding });
      if (url.includes("intent=catalog")) return json(catalog);
      if (url.endsWith("products/vase.js"))
        return json({ variants: [{ id: 1, available: true, price: 1000 }] });
      if (url.endsWith("cart/add.js")) return json({ items: [] });
      throw new Error(`Unexpected request: ${url}`);
    },
  });
  document.head.append = (...nodes) => {
    for (const node of nodes)
      if (typeof node !== "string") {
        vm.runInContext(runtimeSource, context);
        node.onload?.();
      }
  };
  const run = () => vm.runInContext(source, context);
  run();
  const advance = async (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= now) {
        timers.delete(id);
        timer.callback();
      }
    }
    await settle();
  };
  return { root, document, requests, run, advance, timers };
}

async function submitSelection(root: Element) {
  await settle();
  root
    .querySelector(".scene-product")!
    .querySelector("button")!
    .dispatch("click");
  root.querySelector(".scene-controls")!.dispatch("submit");
  await settle();
}

test("consent uses the store name as text while processor and privacy disclosure remain separate", async () => {
  const { root } = harness({ required: true, url: null }, (url) =>
    url.includes("intent=session")
      ? Promise.resolve(
          json({
            token: "test-token",
            demo: false,
            aiProviderLabel: "Google Gemini",
          }),
        )
      : undefined,
  );
  root.dataset.storeName = "A & B <img src=x onerror=alert(1)> $&";
  root.dispatch("scene:appearance");
  await settle();
  const consent = root.querySelector("[data-scene-consent-text]")!;
  assert.equal(
    consent.textContent,
    "I agree to send this photo to A & B <img src=x onerror=alert(1)> $& to create a preview. Preview access expires after 15 minutes, and temporary images are automatically deleted.",
  );
  assert.equal(consent.children.length, 0);
  assert.match(
    root.querySelector("[data-scene-processor]")!.textContent,
    /to Google Gemini to create/,
  );
  assert.equal(
    root.querySelector(".scene-disclosure")!.querySelector("a")?.attributes
      .href,
    "https://scene-studio.online/privacy",
  );
  delete root.dataset.storeName;
  root.dispatch("scene:appearance");
  assert.match(consent.textContent, /send this photo to this store/);
});

test("a changed provider clears consent and disables resubmission until the disclosure is refreshed", async () => {
  const { root, requests, timers } = harness(
    { required: true, url: null },
    (url, options) => {
      if (url.includes("intent=session"))
        return Promise.resolve(
          json({
            token: "test-token",
            demo: false,
            aiProviderLabel: "Google Gemini",
            aiProvider: "gemini",
            aiConfigVersion: 4,
          }),
        );
      if (options.method === "POST")
        return Promise.resolve(
          json(
            {
              error: "Provider changed",
              code: "AI_CONFIGURATION_CHANGED",
            },
            409,
          ),
        );
      return undefined;
    },
  );
  await settle();
  const consent = root
    .querySelectorAll("input")
    .find((node) => node.attributes.name === "consent")!;
  consent.checked = true;
  await submitSelection(root);
  const body = requests.find((request) => request.options.method === "POST")!
    .options.body as FormData;
  assert.equal(body.get("aiProvider"), "gemini");
  assert.equal(body.get("aiConfigVersion"), "4");
  assert.equal(consent.checked, false);
  assert.equal(root.querySelector("[data-scene-generate]")?.disabled, true);
  assert.match(
    root.querySelector(".scene-notice")!.textContent,
    /Refresh this page/,
  );
  assert.equal(root.querySelector(".scene-progress")?.hidden, true);
  assert.equal(timers.size, 0);
});

test("preview stages follow queue and worker state, and stay delivering until the image loads", async () => {
  let status = "queued";
  const { root, advance, requests, timers } = harness(
    { required: true, url: null },
    (url, options) => {
      if (options.method === "POST")
        return Promise.resolve(
          json({ jobId: "fake-job", token: "fake-token" }, 202),
        );
      if (url.includes("intent=status"))
        return Promise.resolve(json({ status }));
      return undefined;
    },
  );
  await submitSelection(root);
  const progress = root.querySelector(".scene-progress")!;
  const preview = root.querySelector(".scene-preview")!;
  assert.equal(progress.hidden, false);
  assert.equal(progress.dataset.stage, "queued");
  assert.equal(
    root.querySelector(".scene-progress-title")?.attributes["aria-live"],
    "polite",
  );
  await advance(1500);
  assert.equal(progress.dataset.stage, "queued");
  status = "running";
  await advance(1500);
  assert.equal(progress.dataset.stage, "creating");
  status = "succeeded";
  await advance(1500);
  assert.equal(progress.dataset.stage, "delivering");
  assert.equal(preview.attributes["aria-busy"], "true");
  assert.equal(preview.querySelector("img")?.hidden, true);
  assert.notEqual(
    root.querySelector(".scene-notice")?.textContent,
    "Your preview is ready.",
  );
  preview.querySelector("img")!.dispatch("load");
  await settle();
  assert.equal(preview.querySelector("img")?.hidden, false);
  assert.equal(progress.hidden, true);
  assert.equal(preview.attributes["aria-busy"], "false");
  assert.equal(
    root.querySelector(".scene-notice")?.textContent,
    "Your preview is ready.",
  );
  assert.equal(root.querySelector("[data-scene-generate]")?.disabled, false);
  assert.equal(timers.size, 0);
  const body = requests.find((request) => request.options.method === "POST")!
    .options.body as FormData;
  assert.equal(body.get("aiProvider"), "openai");
  assert.equal(body.get("aiConfigVersion"), "0");
});

test("failed, expired, timed-out and unloaded previews stop the animation and release timers", async () => {
  for (const outcome of [
    "failed",
    "expired",
    "image-error",
    "image-timeout",
    "unload",
    "timeout",
  ] as const) {
    const { root, document, advance, timers } = harness(
      { required: true, url: null },
      (url, options) => {
        if (options.method === "POST")
          return Promise.resolve(
            json({ jobId: "fake-job", token: "fake-token" }, 202),
          );
        if (url.includes("intent=status")) {
          if (outcome === "expired")
            return Promise.resolve(json({ error: "Preview expired" }, 410));
          return Promise.resolve(
            json({
              status:
                outcome === "failed"
                  ? "failed"
                  : outcome === "timeout"
                    ? "queued"
                    : "succeeded",
            }),
          );
        }
        return undefined;
      },
    );
    await submitSelection(root);
    await advance(outcome === "timeout" ? 240001 : 1500);
    if (outcome === "image-error")
      root
        .querySelector(".scene-preview")!
        .querySelector("img")!
        .dispatch("error");
    if (outcome === "image-timeout") await advance(30000);
    if (outcome === "unload") document.dispatch("shopify:section:unload", root);
    await settle();
    assert.equal(root.querySelector(".scene-progress")?.hidden, true, outcome);
    assert.equal(
      root.querySelector(".scene-preview")?.attributes["aria-busy"],
      "false",
      outcome,
    );
    assert.equal(
      root.querySelector(".scene-preview")?.querySelector("img"),
      null,
      outcome,
    );
    assert.equal(timers.size, 0, outcome);
    assert.notEqual(
      root.querySelector(".scene-notice")?.textContent,
      "Your preview is ready.",
      outcome,
    );
  }
});

test("Free plans keep the linked credit even when hide is selected and the listing is unpublished", async () => {
  const { root } = harness({ required: true, url: null });
  await settle();
  const credit = root.querySelector("[data-scene-branding]")!;
  assert.equal(credit.hidden, false);
  const link = credit.querySelector("a")!;
  assert.equal(link.attributes["aria-label"], "Powered by Scene Studio");
  assert.equal(link.attributes.title, "Powered by Scene Studio");
  assert.equal(link.textContent, "");
  const mark = link.querySelector("img")!;
  assert.equal(mark.attributes.src, "/brand/scene-studio-icon.png");
  assert.equal(mark.attributes.alt, "");
  assert.equal(mark.attributes.width, "24");
  assert.equal(mark.attributes.height, "24");
  assert.equal(
    credit.querySelector("a")?.attributes.href,
    "https://scene-studio.online/",
  );
});

test("active paid branding and appearance changes preserve the catalog without refetching", async () => {
  const { root, requests } = harness({
    required: false,
    url: "https://apps.shopify.com/example-published-app",
  });
  await settle();
  const credit = root.querySelector("[data-scene-branding]")!;
  assert.equal(credit.hidden, true);
  assert.equal(
    credit.querySelector("a")?.attributes.href,
    "https://apps.shopify.com/example-published-app",
  );
  const before = requests.length;
  root.dataset.hideBranding = "false";
  root.dataset.heading = "Build your table";
  root.dataset.description = "Your own description";
  root.dataset.buttonLabel = "See my scene";
  root.dataset.creditLabel = "Scene Studio credit";
  root.dataset.creditIconUrl =
    "https://cdn.shopify.com/fixture/scene-studio-icon.png";
  root.dispatch("scene:appearance");
  assert.equal(
    credit.querySelector("a")?.attributes["aria-label"],
    "Scene Studio credit",
  );
  assert.equal(
    credit.querySelector("img")?.attributes.src,
    root.dataset.creditIconUrl,
  );
  assert.equal(credit.hidden, false);
  assert.equal(
    root.querySelector("[data-scene-heading]")?.textContent,
    "Build your table",
  );
  assert.equal(
    root.querySelector("[data-scene-generate]")?.textContent,
    "See my scene",
  );
  assert.equal(requests.length, before);
});

test("invalid branding URLs and session failures cannot create an unsafe or hidden credit", async () => {
  const invalid = harness({ required: true, url: "javascript:alert(1)" });
  const failed = harness({ required: false, url: null }, (url) =>
    url.includes("intent=session")
      ? Promise.resolve(json({ error: "Unavailable" }, 503))
      : undefined,
  );
  await settle();
  for (const { root } of [invalid, failed]) {
    const credit = root.querySelector("[data-scene-branding]")!;
    assert.equal(credit.hidden, false);
    assert.equal(
      credit.querySelector("a")?.attributes.href,
      "https://scene-studio.online/",
    );
  }
});

test("duplicate assets and section events initialize once; unload cancels requests and permits remount", async () => {
  const { root, document, requests, run } = harness({
    required: true,
    url: null,
  });
  await settle();
  run();
  document.dispatch("shopify:section:load", root);
  await settle();
  assert.equal(
    requests.filter((item) => item.url.includes("intent=session")).length,
    1,
  );
  document.dispatch("shopify:section:unload", root);
  assert.ok(requests.every((item) => item.options.signal?.aborted));
  document.dispatch("shopify:section:load", root);
  await settle();
  assert.equal(
    requests.filter((item) => item.url.includes("intent=session")).length,
    2,
  );
  root.dispatch("scene:destroy");
  assert.equal(root.dataset.ready, undefined);
});

test("late search responses cannot replace results from a newer search", async () => {
  let finishOld: ((response: Response) => void) | undefined;
  const { root, requests } = harness({ required: true, url: null }, (url) => {
    if (url.includes("q=old"))
      return new Promise((resolve) => {
        finishOld = resolve;
      });
    if (url.includes("q=new"))
      return Promise.resolve(
        json({
          ...catalog,
          products: [{ ...catalog.products[0], title: "New result" }],
        }),
      );
    return undefined;
  });
  await settle();
  const form = root.querySelector(".scene-search")!;
  const search = form.querySelector("input")!;
  search.value = "old";
  form.dispatch("submit");
  search.value = "new";
  form.dispatch("submit");
  await settle();
  finishOld!(
    json({
      ...catalog,
      products: [{ ...catalog.products[0], title: "Stale result" }],
    }),
  );
  await settle();
  assert.equal(root.querySelector("h4")?.textContent, "New result");
  assert.equal(
    requests.find((item) => item.url.includes("q=old"))?.options.signal
      ?.aborted,
    true,
  );
});

test("catalog remains responsive while session entitlements are checked", async () => {
  let finishSession: ((response: Response) => void) | undefined;
  const { root, requests } = harness({ required: true, url: null }, (url) =>
    url.includes("intent=session")
      ? new Promise((resolve) => {
          finishSession = resolve;
        })
      : undefined,
  );
  await settle();
  assert.ok(requests.some((request) => request.url.includes("intent=catalog")));
  assert.equal(root.querySelector("h4")?.textContent, "Vase");
  root
    .querySelector(".scene-product")!
    .querySelector("button")!
    .dispatch("click");
  assert.equal(root.querySelector("[data-scene-generate]")?.disabled, true);
  const cart = root
    .querySelectorAll("button")
    .find((button) => button.textContent === "Add selection to bag")!;
  assert.equal(cart.disabled, true);
  cart.dispatch("click");
  assert.equal(
    requests.some((request) => request.url.includes("/cart/")),
    false,
  );
  finishSession!(
    json({
      token: "local-test-token",
      demo: true,
      branding: { required: true, url: null },
    }),
  );
  await settle();
  assert.equal(root.querySelector("[data-scene-generate]")?.disabled, false);
  assert.equal(cart.disabled, true);
  cart.dispatch("click");
  assert.equal(
    requests.some((request) => request.url.includes("/cart/")),
    false,
  );
});

test("multiple blocks keep independent selections and unique label targets", async () => {
  const { root, document, requests } = harness({ required: true, url: null });
  await settle();
  const second = new Element("section");
  second.dataset = { sceneStylist: "", runtimeUrl: "/widget-runtime.js" };
  document.append(second);
  document.dispatch("shopify:section:load", second);
  await settle();
  assert.equal(
    requests.filter((request) => request.url.includes("intent=session")).length,
    2,
  );
  assert.notEqual(
    root.querySelector("input")?.id,
    second.querySelector("input")?.id,
  );
  root
    .querySelector(".scene-product")!
    .querySelector("button")!
    .dispatch("click");
  assert.equal(root.querySelector("[data-scene-generate]")?.disabled, false);
  assert.equal(second.querySelector("[data-scene-generate]")?.disabled, true);
});

test("cart checks and add requests retain Shopify's locale prefix", async () => {
  const { root, requests } = harness({ required: true, url: null });
  await settle();
  root
    .querySelector(".scene-product")!
    .querySelector("button")!
    .dispatch("click");
  root
    .querySelectorAll("button")
    .find((button) => button.textContent === "Add selection to bag")!
    .dispatch("click");
  await settle();
  assert.ok(requests.some((item) => item.url === "/fr/products/vase.js"));
  assert.ok(
    requests.some(
      (item) =>
        item.url === "/fr/cart/add.js" && item.options.method === "POST",
    ),
  );
  assert.equal(
    root.querySelector(".scene-cart-link")?.attributes.href,
    "/fr/cart",
  );
});

test("the loader and runtime stay within Shopify's JavaScript budgets and schema setting IDs are unique", () => {
  assert.ok(Buffer.byteLength(source) < 10_000);
  assert.ok(gzipSync(source).length < 10_000);
  assert.ok(gzipSync(runtimeSource).length < 10_000);
  const liquid = readFileSync(
    new URL(
      "../extensions/scene-stylist/blocks/scene-stylist.liquid",
      import.meta.url,
    ),
    "utf8",
  );
  const schema = JSON.parse(
    liquid.match(/{% schema %}([\s\S]*?){% endschema %}/)![1],
  );
  const ids = schema.settings
    .filter((setting: { id?: string }) => setting.id)
    .map((setting: { id: string }) => setting.id);
  assert.equal(ids.length, new Set(ids).size);
});
