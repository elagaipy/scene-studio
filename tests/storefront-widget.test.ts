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
    Date,
    setTimeout,
    clearTimeout,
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
  return { root, document, requests, run };
}

test("Free plans keep the credit even when hide is selected; unpublished URLs stay plain text", async () => {
  const { root } = harness({ required: true, url: null });
  await settle();
  const credit = root.querySelector("[data-scene-branding]")!;
  assert.equal(credit.hidden, false);
  assert.equal(credit.textContent, "Powered by Scene Studio");
  assert.equal(credit.querySelector("a"), null);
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
  root.dispatch("scene:appearance");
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
    assert.equal(credit.querySelector("a"), null);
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
