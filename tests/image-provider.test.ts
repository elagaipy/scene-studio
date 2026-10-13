import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import sharp from "sharp";

let temporary: string;
let provider: typeof import("../app/services/image-provider.server");
let storage: typeof import("../app/services/storage.server");
let generated: Buffer;
const fixtureModel = "gpt-image-2.5-sunburst";

before(async () => {
  const work = resolve("work");
  await mkdir(work, { recursive: true });
  temporary = await mkdtemp(join(work, "provider-contract-"));
  process.env.NODE_ENV = "test";
  process.env.DEMO_MODE = "false";
  process.env.OPENAI_API_KEY = "fixture";
  process.env.OPENAI_IMAGE_MODEL = fixtureModel;
  process.env.OPENAI_IMAGE_QUALITY = "medium";
  process.env.PRIVATE_STORAGE_PATH = join(temporary, "private");
  provider = await import("../app/services/image-provider.server");
  storage = await import("../app/services/storage.server");
  generated = await sharp({
    create: { width: 16, height: 12, channels: 3, background: "#c5b69c" },
  })
    .jpeg()
    .withMetadata()
    .toBuffer();
});
after(async () => {
  if (temporary) {
    assert.ok(resolve(temporary).startsWith(resolve("work") + sep));
    await rm(temporary, { recursive: true, force: true });
  }
});

const request = (input: object = {}, sourceKey: string | null = null) => ({
  prompt: "Arrange the selected pieces naturally.",
  style: "minimal",
  inputJson: JSON.stringify(input),
  sourceKey,
});
const success = () =>
  Response.json({ data: [{ b64_json: generated.toString("base64") }] });
function urlOf(input: Parameters<typeof fetch>[0]): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}
const product = (
  imageUrl = "https://cdn.shopify.com/s/files/fixture/vase.jpg",
  quantity = 2,
) => ({
  variantId: "gid://shopify/ProductVariant/1",
  title: "Ivory vase",
  imageUrl,
  quantity,
});

test("text-only generation sends one image JSON request and normalizes returned pixels", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(urlOf(url), "https://api.openai.com/v1/images/generations");
    assert.equal(init?.method, "POST");
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer fixture",
    );
    assert.equal(
      new Headers(init?.headers).get("Content-Type"),
      "application/json",
    );
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, fixtureModel);
    assert.equal(body.n, 1);
    assert.equal(body.size, "1024x1024");
    assert.equal(body.quality, "medium");
    assert.equal(body.output_format, "png");
    assert.match(body.prompt, /Arrange the selected pieces naturally/);
    assert.ok(init?.signal instanceof AbortSignal);
    return success();
  };
  const output = await provider.generateImage(request(), fetcher);
  assert.equal(calls, 1);
  assert.equal(output.extension, "png");
  const metadata = await sharp(output.bytes).metadata();
  assert.equal(metadata.format, "png");
  assert.equal(metadata.width, 16);
  assert.equal(metadata.height, 12);
  assert.equal(metadata.exif, undefined);
});

test("table and product references send multipart in source-first order with matching prompt quantities", async () => {
  const tableBytes = await sharp({
    create: { width: 24, height: 18, channels: 3, background: "#e0c4a3" },
  })
    .png()
    .toBuffer();
  const sourceKey = await storage.savePrivate(tableBytes);
  const products = [
    product(),
    {
      ...product("https://cdn.shopify.com/s/files/fixture/plate.jpg", 4),
      variantId: "gid://shopify/ProductVariant/2",
      title: "Stoneware plate",
    },
  ];
  const calls: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    const endpoint = urlOf(url);
    calls.push(endpoint);
    if (endpoint.startsWith("https://cdn.shopify.com/")) {
      assert.equal(init?.redirect, "error");
      assert.equal(new Headers(init?.headers).get("Authorization"), null);
      assert.ok(init?.signal instanceof AbortSignal);
      return new Response(new Uint8Array(generated), {
        headers: { "Content-Type": "image/jpeg" },
      });
    }
    assert.equal(endpoint, "https://api.openai.com/v1/images/edits");
    assert.equal(init?.method, "POST");
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer fixture",
    );
    assert.equal(new Headers(init?.headers).get("Content-Type"), null);
    assert.ok(init?.body instanceof FormData);
    const form = init.body;
    assert.equal(form.get("model"), fixtureModel);
    assert.equal(form.get("n"), "1");
    assert.equal(form.get("size"), "1024x1024");
    assert.match(String(form.get("prompt")), /reference 2: 2 × Ivory vase/);
    assert.match(
      String(form.get("prompt")),
      /reference 3: 4 × Stoneware plate/,
    );
    assert.match(
      String(form.get("prompt")),
      /Table width is approximately 140 cm/,
    );
    const images = form.getAll("image[]") as File[];
    assert.equal(images.length, 3);
    assert.equal(images[0].name, "table.png");
    assert.deepEqual(Buffer.from(await images[0].arrayBuffer()), tableBytes);
    for (const reference of images.slice(1)) {
      assert.equal(reference.type, "image/png");
      assert.equal(
        (await sharp(Buffer.from(await reference.arrayBuffer())).metadata())
          .format,
        "png",
      );
    }
    return success();
  };
  const output = await provider.generateImage(
    request(
      { products, tableWidth: 140, hasTablePhoto: true, consent: true },
      sourceKey,
    ),
    fetcher,
  );
  assert.equal(output.extension, "png");
  assert.deepEqual(calls, [
    products[0].imageUrl,
    products[1].imageUrl,
    "https://api.openai.com/v1/images/edits",
  ]);
});

test("product-only reference numbering starts at one and uses image edits", async () => {
  const fetcher: typeof fetch = async (url, init) => {
    if (urlOf(url).startsWith("https://cdn.shopify.com/"))
      return new Response(new Uint8Array(generated));
    assert.equal(urlOf(url), "https://api.openai.com/v1/images/edits");
    assert.ok(init?.body instanceof FormData);
    assert.match(
      String(init.body.get("prompt")),
      /reference 1: 2 × Ivory vase/,
    );
    assert.equal(
      (init.body.getAll("image[]")[0] as File).name,
      "product-0.png",
    );
    return success();
  };
  await provider.generateImage(
    request({ products: [product()], hasTablePhoto: false }),
    fetcher,
  );
});

test("arbitrary product hosts and credential-bearing URLs are rejected before any provider contact", async () => {
  const urls = [
    "https://attacker.example/photo.png",
    "http://cdn.shopify.com/photo.png",
    "https://cdn.shopify.com.attacker.example/photo.png",
    "https://user:password@cdn.shopify.com/photo.png",
    "http://127.0.0.1/photo.png",
  ];
  for (const imageUrl of urls) {
    let calls = 0;
    const fetcher: typeof fetch = async () => {
      calls++;
      throw new Error("No network request was expected");
    };
    await assert.rejects(
      provider.generateImage(
        request({ products: [product(imageUrl)] }),
        fetcher,
      ),
      (error: unknown) =>
        error instanceof provider.ProviderError && error.uncertain === false,
    );
    assert.equal(calls, 0);
  }
});

test("unavailable product references fail before OpenAI and never follow redirects", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(urlOf(url), product().imageUrl);
    assert.equal(init?.redirect, "error");
    return new Response(null, {
      status: 302,
      headers: { Location: "http://127.0.0.1/private" },
    });
  };
  await assert.rejects(
    provider.generateImage(request({ products: [product()] }), fetcher),
    (error: unknown) =>
      error instanceof provider.ProviderError && error.uncertain === false,
  );
  assert.equal(calls, 1);
});

for (const scenario of [
  {
    name: "400 rejection",
    uncertain: false,
    reply: () => new Response("declined", { status: 400 }),
  },
  {
    name: "429 rejection",
    uncertain: false,
    reply: () => new Response("limited", { status: 429 }),
  },
  {
    name: "network interruption",
    uncertain: true,
    reply: () => {
      throw new Error("fixture-network-interruption");
    },
  },
  {
    name: "500 response",
    uncertain: true,
    reply: () => new Response("unavailable", { status: 500 }),
  },
  {
    name: "200 with missing output",
    uncertain: true,
    reply: () => Response.json({ data: [] }),
  },
  {
    name: "200 with null response",
    uncertain: true,
    reply: () => Response.json(null),
  },
  {
    name: "200 with non-string output",
    uncertain: true,
    reply: () => Response.json({ data: [{ b64_json: 42 }] }),
  },
  {
    name: "200 with unreadable JSON",
    uncertain: true,
    reply: () => new Response("not JSON", { status: 200 }),
  },
  {
    name: "200 with invalid image",
    uncertain: true,
    reply: () =>
      Response.json({
        data: [{ b64_json: Buffer.from("not-an-image").toString("base64") }],
      }),
  },
  {
    name: "200 with oversized declared response",
    uncertain: true,
    reply: () => new Response("{}", { headers: { "Content-Length": String(17 * 1024 * 1024) } }),
  },
]) {
  test(`${scenario.name} reports its money boundary and never sends an automatic second request`, async () => {
    let calls = 0;
    const fetcher: typeof fetch = async (url) => {
      calls++;
      assert.equal(urlOf(url), "https://api.openai.com/v1/images/generations");
      return scenario.reply();
    };
    await assert.rejects(
      provider.generateImage(request(), fetcher),
      (error: unknown) =>
        error instanceof provider.ProviderError &&
        error.uncertain === scenario.uncertain,
    );
    assert.equal(calls, 1);
  });
}

test("oversized streamed response is cancelled and remains uncertain without retry", async () => {
  let cancelled = false, calls = 0;
  const chunk = new Uint8Array(1024 * 1024);
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(chunk); },
    cancel() { cancelled = true; },
  });
  const fetcher: typeof fetch = async () => { calls++; return new Response(stream); };
  await assert.rejects(provider.generateImage(request(), fetcher), (error: unknown) => error instanceof provider.ProviderError && error.uncertain);
  assert.equal(calls, 1); assert.equal(cancelled, true);
});
