import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, resolve, sep } from "node:path";
import sharp from "sharp";
import { randomBytes } from "node:crypto";

let temporary: string;
let provider: typeof import("../app/services/image-provider.server");
let storage: typeof import("../app/services/storage.server");
let generated: Buffer;
let db: (typeof import("../app/db.server"))["default"];
const fixtureModel = "gpt-image-2.5-sunburst";

before(async () => {
  const work = resolve("work");
  await mkdir(work, { recursive: true });
  temporary = await mkdtemp(join(work, "provider-contract-"));
  process.env.NODE_ENV = "test";
  process.env.DEMO_MODE = "false";
  process.env.OPENAI_API_KEY = "fixture-api-key";
  process.env.OPENAI_IMAGE_MODEL = fixtureModel;
  process.env.OPENAI_IMAGE_QUALITY = "medium";
  process.env.PRIVATE_STORAGE_PATH = join(temporary, "private");
  const file = join(temporary, "test.sqlite");
  await writeFile(file, "");
  process.env.DATABASE_URL = `file:${file.replaceAll("\\", "/")}`;
  const result = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  db = (await import("../app/db.server")).default;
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
  await db?.$disconnect();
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
      "Bearer fixture-api-key",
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
      "Bearer fixture-api-key",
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
    reply: () =>
      new Response("{}", {
        headers: { "Content-Length": String(17 * 1024 * 1024) },
      }),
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
  let cancelled = false,
    calls = 0;
  const chunk = new Uint8Array(1024 * 1024);
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunk);
    },
    cancel() {
      cancelled = true;
    },
  });
  const fetcher: typeof fetch = async () => {
    calls++;
    return new Response(stream);
  };
  await assert.rejects(
    provider.generateImage(request(), fetcher),
    (error: unknown) =>
      error instanceof provider.ProviderError && error.uncertain,
  );
  assert.equal(calls, 1);
  assert.equal(cancelled, true);
});

function config(
  preset: "fast" | "balanced" | "detail" = "fast",
  selected: "openai" | "gemini" = "gemini",
) {
  return {
    provider: selected,
    model: selected === "openai" ? fixtureModel : "gemini-3.1-flash-image",
    preset,
    quality:
      preset === "fast"
        ? ("low" as const)
        : preset === "balanced"
          ? ("medium" as const)
          : ("high" as const),
    apiKey: "fixture-gemini-key",
    version: 7,
  };
}
const geminiSuccess = () =>
  Response.json({
    candidates: [
      {
        finishReason: "STOP",
        content: {
          parts: [
            {
              thought: true,
              inlineData: {
                mimeType: "image/png",
                data: "ignored-internal-thought",
              },
            },
            {
              inlineData: {
                mimeType: "image/jpeg",
                data: generated.toString("base64"),
              },
            },
          ],
        },
      },
    ],
  });

test("Gemini multi-reference requests preserve photo-first order, one-image prompt, quantities, and fixed official host", async () => {
  const sourceKey = await storage.savePrivate(
    await storage.normalizePhoto(generated),
  );
  let providerCalls = 0;
  const fetcher: typeof fetch = async (url, init) => {
    if (urlOf(url).startsWith("https://cdn.shopify.com/"))
      return new Response(new Uint8Array(generated));
    providerCalls++;
    assert.equal(
      urlOf(url),
      "https://generativelanguage.googleapis.com/v1/models/gemini-3.1-flash-image:generateContent",
    );
    assert.equal(init?.redirect, "error");
    assert.equal(
      new Headers(init?.headers).get("x-goog-api-key"),
      "fixture-gemini-key",
    );
    const body = JSON.parse(String(init?.body));
    assert.equal(body.generationConfig.candidateCount, 1);
    assert.deepEqual(body.generationConfig.responseModalities, ["IMAGE"]);
    assert.deepEqual(body.generationConfig.imageConfig, {
      aspectRatio: "1:1",
      imageSize: "1K",
    });
    assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
    assert.equal(body.contents[0].parts.length, 4);
    assert.match(body.contents[0].parts[0].text, /reference 2: 2 × Ivory vase/);
    assert.match(
      body.contents[0].parts[0].text,
      /Return exactly one final image/,
    );
    for (const part of body.contents[0].parts.slice(1)) {
      assert.equal(part.inlineData.mimeType, "image/png");
      assert.equal(
        (await sharp(Buffer.from(part.inlineData.data, "base64")).metadata())
          .format,
        "png",
      );
    }
    return geminiSuccess();
  };
  const output = await provider.generateImage(
    request(
      {
        products: [product(), product("https://cdn.shopify.com/plate.png", 4)],
        aiProvider: "gemini",
        aiConfigVersion: 7,
      },
      sourceKey,
    ),
    fetcher,
    config(),
  );
  assert.equal(providerCalls, 1);
  assert.equal(output.extension, "png");
  assert.equal((await sharp(output.bytes).metadata()).format, "png");
  assert.equal((await sharp(output.bytes).metadata()).exif, undefined);
});

test("Gemini resolution presets map to documented sizes and Pro does not receive unsupported thinking levels", async () => {
  for (const [preset, size] of [
    ["balanced", "2K"],
    ["detail", "4K"],
  ] as const) {
    let calls = 0;
    await provider.generateImage(
      request(),
      async (_url, init) => {
        calls++;
        const body = JSON.parse(String(init?.body));
        assert.equal(body.generationConfig.imageConfig.imageSize, size);
        assert.equal(body.generationConfig.thinkingConfig, undefined);
        return geminiSuccess();
      },
      { ...config(preset), model: "gemini-3-pro-image" },
    );
    assert.equal(calls, 1);
  }
});

test("changed processor/version is rejected before photo reads and every network call", async () => {
  for (const input of [
    { aiProvider: "openai", aiConfigVersion: 7 },
    { aiProvider: "gemini", aiConfigVersion: 6 },
  ]) {
    let calls = 0;
    await assert.rejects(
      provider.generateImage(
        request(input, "invalid-private-path"),
        async () => {
          calls++;
          throw new Error();
        },
        config(),
      ),
      (error: unknown) =>
        error instanceof provider.ProviderError &&
        !error.uncertain &&
        /settings changed/.test(error.message),
    );
    assert.equal(calls, 0);
  }
});

test("legacy or incomplete photo consent can only dispatch to OpenAI, never Gemini", async () => {
  for (const input of [{}, { aiProvider: "gemini" }, { aiConfigVersion: 7 }]) {
    let calls = 0;
    await assert.rejects(
      provider.generateImage(
        request(input, "invalid-private-path"),
        async () => {
          calls++;
          throw new Error();
        },
        config(),
      ),
      (error: unknown) =>
        error instanceof provider.ProviderError &&
        !error.uncertain &&
        /settings changed/.test(error.message),
    );
    assert.equal(calls, 0);
  }
  const sourceKey = await storage.savePrivate(
    await storage.normalizePhoto(generated),
  );
  let calls = 0;
  const result = await provider.generateImage(
    request({}, sourceKey),
    async (url) => {
      calls++;
      assert.equal(urlOf(url), "https://api.openai.com/v1/images/edits");
      return success();
    },
    config("balanced", "openai"),
  );
  assert.equal(result.extension, "png");
  assert.equal(calls, 1);
});

test("OpenAI Fast requests JPEG for both endpoints and all presets store normalized PNG", async () => {
  for (const preset of ["fast", "balanced", "detail"] as const) {
    for (const withReference of [false, true]) {
      let paidCalls = 0;
      const result = await provider.generateImage(
        request(withReference ? { products: [product()] } : {}),
        async (url, init) => {
          if (urlOf(url).startsWith("https://cdn.shopify.com/"))
            return new Response(new Uint8Array(generated));
          paidCalls++;
          const format =
            init?.body instanceof FormData
              ? init.body.get("output_format")
              : JSON.parse(String(init?.body)).output_format;
          assert.equal(format, preset === "fast" ? "jpeg" : "png");
          return success();
        },
        config(preset, "openai"),
      );
      assert.equal(paidCalls, 1);
      assert.equal(result.extension, "png");
      assert.equal((await sharp(result.bytes).metadata()).format, "png");
      assert.equal((await sharp(result.bytes).metadata()).exif, undefined);
    }
  }
});

test("CDN downloads run at concurrency two, preserve input order, and use one immutable provider snapshot", async () => {
  const selected = [0, 1, 2, 3].map((index) =>
    product(`https://cdn.shopify.com/reference-${index}.png`, index + 1),
  );
  const colors = await Promise.all(
    selected.map((_, index) =>
      sharp({
        create: {
          width: 8 + index,
          height: 8,
          channels: 3,
          background: "#bbbbaa",
        },
      })
        .png()
        .toBuffer(),
    ),
  );
  let active = 0,
    maximum = 0,
    providerCalls = 0;
  const mutable = config("fast", "openai");
  await provider.generateImage(
    request({ products: selected }),
    async (url, init) => {
      const index = selected.findIndex((item) => item.imageUrl === urlOf(url));
      if (index >= 0) {
        active++;
        maximum = Math.max(maximum, active);
        mutable.provider = "gemini";
        mutable.model = "gemini-3-pro-image";
        mutable.apiKey = "changed-during-reference-fetch";
        await new Promise((resolve) => setTimeout(resolve, index % 2 ? 2 : 20));
        active--;
        return new Response(new Uint8Array(colors[index]));
      }
      providerCalls++;
      assert.equal(urlOf(url), "https://api.openai.com/v1/images/edits");
      assert.equal(
        new Headers(init?.headers).get("Authorization"),
        "Bearer fixture-gemini-key",
      );
      assert.ok(init?.body instanceof FormData);
      const files = init.body.getAll("image[]") as File[];
      for (let index = 0; index < files.length; index++)
        assert.equal(
          (
            await sharp(
              Buffer.from(await files[index].arrayBuffer()),
            ).metadata()
          ).width,
          8 + index,
        );
      return success();
    },
    mutable,
  );
  assert.equal(maximum, 2);
  assert.equal(providerCalls, 1);
});

test("all reference URLs are checked before any download, including a later malicious entry", async () => {
  let calls = 0;
  await assert.rejects(
    provider.generateImage(
      request({
        products: [product(), product("https://attacker.example/photo.png")],
      }),
      async () => {
        calls++;
        throw new Error();
      },
      config(),
    ),
    (error: unknown) =>
      error instanceof provider.ProviderError && !error.uncertain,
  );
  assert.equal(calls, 0);
});

test("Gemini enforces total serialized request cap before any paid request", async () => {
  const large = await sharp(randomBytes(1200 * 1200 * 3), {
    raw: { width: 1200, height: 1200, channels: 3 },
  })
    .png()
    .toBuffer();
  assert.ok(large.length < 6 * 1024 * 1024);
  let providerCalls = 0;
  await assert.rejects(
    provider.generateImage(
      request({
        products: Array.from({ length: 4 }, (_, i) =>
          product(`https://cdn.shopify.com/${i}.png`),
        ),
      }),
      async (url) => {
        if (!urlOf(url).startsWith("https://cdn.shopify.com/")) {
          providerCalls++;
          throw new Error();
        }
        return new Response(new Uint8Array(large));
      },
      config(),
    ),
    (error: unknown) =>
      error instanceof provider.ProviderError &&
      !error.uncertain &&
      /too large/.test(error.message),
  );
  assert.equal(providerCalls, 0);
});

for (const reply of [
  () => Response.json({ promptFeedback: { blockReason: "IMAGE_SAFETY" } }),
  () =>
    Response.json({
      candidates: [{ finishReason: "IMAGE_SAFETY", content: { parts: [] } }],
    }),
  () =>
    Response.json({
      candidates: [
        {
          content: {
            parts: [{ inlineData: { mimeType: "text/html", data: "bad" } }],
          },
        },
      ],
    }),
  () =>
    Response.json({
      candidates: [
        {
          content: {
            parts: [
              {
                inlineData: { mimeType: "image/png", data: "!invalid-base64!" },
              },
            ],
          },
        },
      ],
    }),
  () => Response.json(null),
  () => new Response("fixture-private-error", { status: 500 }),
]) {
  test("unconfirmed Gemini result is uncertain, hides raw errors, and never retries", async () => {
    let calls = 0;
    await assert.rejects(
      provider.generateImage(
        request(),
        async () => {
          calls++;
          return reply();
        },
        config(),
      ),
      (error: unknown) =>
        error instanceof provider.ProviderError &&
        error.uncertain &&
        !error.message.includes("fixture-private-error"),
    );
    assert.equal(calls, 1);
  });
}
