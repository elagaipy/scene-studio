import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, mock, test } from "node:test";
import type { ActionFunctionArgs } from "react-router";
import sharp from "sharp";

const repository = fileURLToPath(new URL("../", import.meta.url));
const originalCwd = process.cwd();
let directory: string;
let privatePath: string;
let photo: Buffer;
let shopId: string;
let db: (typeof import("../app/db.server"))["default"];
let security: typeof import("../app/services/security.server");
let proxy: typeof import("../app/routes/proxy.style");

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "scene-provider-consent-"));
  privatePath = join(directory, "private");
  await mkdir(privatePath);
  await mkdir(join(directory, "prisma"));
  await writeFile(
    join(directory, "package.json"),
    '{"name":"provider-consent-fixture","private":true}',
  );
  await mkdir(join(directory, "node_modules"));
  await writeFile(join(directory, "test.sqlite"), "");
  await copyFile(
    join(repository, "prisma/schema.prisma"),
    join(directory, "prisma/schema.prisma"),
  );
  await cp(
    join(repository, "prisma/migrations"),
    join(directory, "prisma/migrations"),
    { recursive: true },
  );
  // Keep both Prisma's dotenv discovery and app configuration away from real credentials.
  process.chdir(directory);
  process.env.DATABASE_URL = `file:${join(directory, "test.sqlite").replaceAll("\\", "/")}`;
  process.env.PRIVATE_STORAGE_PATH = privatePath;
  process.env.DEMO_MODE = "true";
  process.env.NODE_ENV = "test";
  process.env.STOREFRONT_SESSION_SECRET =
    "provider-consent-fixture-secret-only";
  process.env.SHOPIFY_APP_STORE_URL = "";
  const migration = spawnSync(
    process.execPath,
    [
      join(repository, "node_modules/prisma/build/index.js"),
      "migrate",
      "deploy",
    ],
    { cwd: directory, env: process.env, encoding: "utf8", timeout: 30000 },
  );
  assert.equal(migration.status, 0, migration.stdout + migration.stderr);
  mock.method(globalThis, "fetch", async () => {
    assert.fail("Provider consent fixtures must never make network requests");
  });
  db = (await import("../app/db.server")).default;
  security = await import("../app/services/security.server");
  proxy = await import("../app/routes/proxy.style");
  photo = await sharp({
    create: { width: 12, height: 8, channels: 3, background: "#b6a083" },
  })
    .png()
    .toBuffer();
});

beforeEach(async () => {
  await db.shop.deleteMany();
  await db.rateLimitBucket.deleteMany();
  assert.equal(dirname(privatePath), directory);
  await rm(privatePath, { recursive: true, force: true });
  await mkdir(privatePath);
  const shop = await db.shop.create({
    data: {
      domain: "demo.myshopify.com",
      name: "Provider consent fixture",
      periodStart: new Date(Date.now() - 1000),
      periodEnd: new Date(Date.now() + 86400000),
      widgetEnabled: true,
    },
  });
  shopId = shop.id;
});

after(async () => {
  await db?.$disconnect();
  mock.restoreAll();
  process.chdir(originalCwd);
  if (directory) {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith("scene-provider-consent-"));
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100,
    });
  }
});

function args(form?: FormData): ActionFunctionArgs {
  const url = new URL("http://localhost/proxy/style?intent=session");
  return {
    request: new Request(
      url,
      form ? { method: "POST", body: form } : undefined,
    ),
    url,
    pattern: url.pathname,
    params: {},
    context: {},
  };
}

function previewForm(
  options: {
    provider?: string;
    version?: string;
    photo?: Buffer;
    consent?: boolean;
  } = {},
) {
  const form = new FormData();
  form.set("session", security.issueStorefrontToken(shopId));
  form.set("requestId", randomUUID());
  form.set(
    "selection",
    JSON.stringify([
      { variantId: "gid://shopify/ProductVariant/1001", quantity: 1 },
    ]),
  );
  form.set("style", "minimal");
  form.set("prompt", "Arrange the selected products on a table.");
  if (options.provider !== undefined) form.set("aiProvider", options.provider);
  if (options.version !== undefined)
    form.set("aiConfigVersion", options.version);
  if (options.photo)
    form.set(
      "photo",
      new File([new Uint8Array(options.photo)], "fixture.png", {
        type: "image/png",
      }),
    );
  if (options.consent !== false) form.set("consent", "yes");
  return form;
}

function jsonResult(value: unknown): {
  data: Record<string, unknown>;
  init?: ResponseInit;
} {
  assert.ok(
    value &&
      typeof value === "object" &&
      !(value instanceof Response) &&
      "data" in value,
  );
  return value as { data: Record<string, unknown>; init?: ResponseInit };
}

async function assertNoPreviewSideEffects() {
  assert.equal(await db.generationJob.count(), 0);
  assert.equal(await db.usagePeriod.count(), 0);
  assert.equal(await db.usageEvent.count(), 0);
  assert.equal(await db.billingOutbox.count(), 0);
  assert.deepEqual(await readdir(privatePath), []);
}

test("the actual demo session returns the processor and version to which consent is bound", async () => {
  const result = jsonResult(await proxy.loader(args()));
  assert.equal(result.data.aiProvider, "openai");
  assert.equal(result.data.aiProviderLabel, "OpenAI");
  assert.equal(result.data.aiConfigVersion, 0);
  assert.equal(result.data.demo, true);
  assert.equal(typeof result.data.token, "string");
});

test("photo submissions reject absent, different or malformed provider markers before storing or reserving", async () => {
  for (const markers of [
    {},
    { provider: "gemini", version: "0" },
    { provider: "openai", version: "1" },
    { version: "0" },
    { provider: "openai" },
    { provider: "openai", version: "-1" },
    { provider: "openai", version: "NaN" },
    { provider: "openai", version: "0e0" },
    { provider: "fixture-untrusted-provider", version: "0" },
  ]) {
    const form = previewForm({ ...markers, photo });
    const result = jsonResult(await proxy.action(args(form)));
    assert.equal(result.init?.status, 409, JSON.stringify(markers));
    assert.equal(result.data.code, "AI_CONFIGURATION_CHANGED");
    assert.equal(
      result.data.error,
      "The AI settings changed. Refresh this page, review the photo privacy note, and try again.",
    );
    assert.deepEqual(Object.keys(result.data).sort(), ["code", "error"]);
    assert.doesNotMatch(
      JSON.stringify(result.data),
      /fixture-untrusted|apiKey|stack|DATABASE|STOREFRONT_SESSION|inputJson/,
    );
    assert.equal(
      new Headers(result.init?.headers).get("Cache-Control"),
      "no-store",
    );
    await assertNoPreviewSideEffects();
  }
  // Even invalid image bytes reach the provider-conflict response before image decoding.
  const invalid = jsonResult(
    await proxy.action(
      args(
        previewForm({
          provider: "gemini",
          version: "0",
          photo: Buffer.from("invalid fixture image"),
        }),
      ),
    ),
  );
  assert.equal(invalid.init?.status, 409);
  assert.equal(invalid.data.code, "AI_CONFIGURATION_CHANGED");
  await assertNoPreviewSideEffects();
});

test("matching photo consent queues normalized storage and immutable provider markers without generating an image", async () => {
  const result = jsonResult(
    await proxy.action(
      args(previewForm({ provider: "openai", version: "0", photo })),
    ),
  );
  assert.equal(result.init?.status, 202);
  const job = await db.generationJob.findUniqueOrThrow({
    where: { id: String(result.data.jobId) },
  });
  const input = JSON.parse(job.inputJson);
  assert.equal(input.aiProvider, "openai");
  assert.equal(input.aiConfigVersion, 0);
  assert.equal(input.consent, true);
  assert.equal(input.hasTablePhoto, true);
  assert.match(input.photoHash, /^[a-f0-9]{64}$/);
  assert.equal(job.status, "queued");
  assert.equal(job.outputKey, null);
  assert.ok(job.sourceKey);
  assert.deepEqual(await readdir(privatePath), [job.sourceKey]);
  const stored = await readFile(join(privatePath, job.sourceKey));
  assert.equal((await sharp(stored).metadata()).format, "png");
  const period = await db.usagePeriod.findUniqueOrThrow({
    where: { id: job.periodId },
  });
  assert.equal(period.reserved, 1);
  assert.equal(period.succeeded, 0);
  assert.equal(await db.usageEvent.count(), 0);
  assert.equal(await db.billingOutbox.count(), 0);
  assert.doesNotMatch(job.inputJson, /apiKey|credential|SESSION_SECRET/);
});

test("matching processor markers never substitute for explicit photo consent", async () => {
  await assert.rejects(
    proxy.action(
      args(
        previewForm({
          provider: "openai",
          version: "0",
          photo,
          consent: false,
        }),
      ),
    ),
    (error: unknown) => error instanceof Response && error.status === 400,
  );
  await assertNoPreviewSideEffects();
});

test("legacy requests without photos are allowed and still bind the current provider at queue time", async () => {
  const form = previewForm();
  form.delete("consent");
  const result = jsonResult(await proxy.action(args(form)));
  assert.equal(result.init?.status, 202);
  const job = await db.generationJob.findUniqueOrThrow({
    where: { id: String(result.data.jobId) },
  });
  const input = JSON.parse(job.inputJson);
  assert.equal(input.aiProvider, "openai");
  assert.equal(input.aiConfigVersion, 0);
  assert.equal(input.hasTablePhoto, false);
  assert.equal(input.consent, false);
  assert.equal(job.sourceKey, null);
  assert.equal(job.status, "queued");
  assert.deepEqual(await readdir(privatePath), []);
});

test("non-photo requests with stale markers cannot silently use a different processor", async () => {
  const result = jsonResult(
    await proxy.action(args(previewForm({ provider: "gemini", version: "0" }))),
  );
  assert.equal(result.init?.status, 409);
  assert.equal(result.data.code, "AI_CONFIGURATION_CHANGED");
  await assertNoPreviewSideEffects();
});
