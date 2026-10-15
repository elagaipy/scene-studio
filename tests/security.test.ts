import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import {
  mkdtemp,
  mkdir,
  rm,
  writeFile,
  access,
  utimes,
  readFile,
} from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { createHmac, randomUUID, scryptSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import sharp from "sharp";

let temporary: string;
let privatePath: string;
let db: (typeof import("../app/db.server"))["default"];
let security: typeof import("../app/services/security.server");
let storage: typeof import("../app/services/storage.server");
let core: typeof import("../app/services/core.server");
let worker: typeof import("../app/services/worker.server");
let webhooks: typeof import("../app/services/webhooks.server");

before(async () => {
  const work = resolve("work");
  await mkdir(work, { recursive: true });
  temporary = await mkdtemp(join(work, "security-db-"));
  const database = join(temporary, "test.sqlite");
  await writeFile(database, "");
  privatePath = join(temporary, "private");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  process.env.PRIVATE_STORAGE_PATH = privatePath;
  process.env.DEMO_MODE = "true";
  process.env.NODE_ENV = "test";
  process.env.OPERATOR_SESSION_SECRET =
    "fixture-session-secret-never-used-in-production";
  process.env.STOREFRONT_SESSION_SECRET =
    "fixture-storefront-secret-never-used-in-production";
  const salt = "fixture-salt";
  process.env.OPERATOR_PASSWORD_HASH = `${salt}:${scryptSync("fixture-password", salt, 64).toString("hex")}`;
  const migration = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(migration.status, 0, migration.stdout + migration.stderr);
  db = (await import("../app/db.server")).default;
  security = await import("../app/services/security.server");
  storage = await import("../app/services/storage.server");
  core = await import("../app/services/core.server");
  worker = await import("../app/services/worker.server");
  webhooks = await import("../app/services/webhooks.server");
});
beforeEach(async () => {
  await db.shop.deleteMany();
  await db.rateLimitBucket.deleteMany();
  process.env.PRIVATE_STORAGE_PATH = privatePath;
});
after(async () => {
  await db?.$disconnect();
  if (temporary) {
    assert.ok(resolve(temporary).startsWith(resolve("work") + sep));
    await rm(temporary, { recursive: true, force: true });
  }
});

const missing = async (path: string) => {
  await assert.rejects(access(path));
};
const input = (key: string, sourceKey?: string) => ({
  idempotencyKey: key,
  prompt: "Style a table.",
  style: "minimal",
  inputJson: JSON.stringify({
    consent: true,
    demo: true,
    hasTablePhoto: !!sourceKey,
  }),
  sourceKey,
  expiresAt: new Date(Date.now() + 15 * 60000),
});

test("private storage rejects path traversal, strips metadata, and cleans only stale orphan files", async () => {
  assert.throws(() => storage.storagePath("../outside.png"));
  assert.throws(() => storage.storagePath("C:\\outside.png"));
  await assert.rejects(
    storage.normalizePhoto(Buffer.from("not-an-image")),
    (error: unknown) => error instanceof Response && error.status === 400,
  );
  const bytes = await sharp({
    create: { width: 12, height: 8, channels: 3, background: "#c0a080" },
  })
    .jpeg()
    .withMetadata()
    .toBuffer();
  const normalized = await storage.normalizePhoto(bytes);
  const metadata = await sharp(normalized).metadata();
  assert.equal(metadata.format, "png");
  assert.equal(metadata.exif, undefined);
  const referenced = await storage.savePrivate(normalized);
  const orphan = await storage.savePrivate(normalized);
  const live = await storage.savePrivate(normalized);
  const pending = `${randomUUID()}.png.pending`;
  await writeFile(join(privatePath, pending), normalized);
  const unrelated = "unrelated.txt";
  await writeFile(join(privatePath, unrelated), "keep");
  const old = new Date(Date.now() - 20 * 60000);
  for (const key of [referenced, orphan, pending])
    await utimes(join(privatePath, key), old, old);
  assert.equal(await storage.cleanupPrivateOrphans(new Set([referenced])), 2);
  await access(storage.storagePath(referenced));
  await access(storage.storagePath(live));
  await access(join(privatePath, unrelated));
  await missing(storage.storagePath(orphan));
  await missing(join(privatePath, pending));
});

test("scoped storefront capabilities reject tampering, expiry, and malformed claims", () => {
  const token = security.issueStorefrontToken("shop-one");
  assert.equal(security.verifyStorefrontToken("shop-one", token).length, 64);
  assert.throws(() => security.verifyStorefrontToken("shop-two", token));
  assert.throws(() =>
    security.verifyStorefrontToken("shop-one", `${token}extra`),
  );
  const signed = (value: object) => {
    const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${payload}.${createHmac("sha256", process.env.STOREFRONT_SESSION_SECRET!).update(payload).digest("base64url")}`;
  };
  assert.throws(() =>
    security.verifyStorefrontToken(
      "shop-one",
      signed({ shopId: "shop-one", nonce: "fixture", exp: Date.now() - 1 }),
    ),
  );
  assert.throws(() =>
    security.verifyStorefrontToken(
      "shop-one",
      signed({ shopId: "shop-one", nonce: "fixture" }),
    ),
  );
  assert.throws(() =>
    security.verifyStorefrontToken("shop-one", `${token}.extra`),
  );
});

test("operator cookies require signed credentials and matching origin", async () => {
  assert.equal(security.verifyOperatorPassword("fixture-password"), true);
  assert.equal(security.verifyOperatorPassword("wrong-password"), false);
  const cookie = (await security.createOperatorSession()).split(";")[0];
  const request = new Request("https://app.example/operator", {
    headers: { Cookie: cookie },
  });
  assert.equal((await security.requireOperator(request)).actor, "owner");
  await assert.rejects(
    security.requireOperator(
      new Request("https://app.example/operator", {
        headers: { Cookie: cookie + "bad" },
      }),
    ),
  );
  const previous = process.env.SHOPIFY_APP_URL;
  process.env.SHOPIFY_APP_URL = "https://app.example";
  try {
    assert.doesNotThrow(() =>
      security.assertSameOrigin(
        new Request("https://app.example/operator", {
          headers: { Origin: "https://app.example" },
        }),
      ),
    );
    assert.throws(() =>
      security.assertSameOrigin(
        new Request("https://app.example/operator", {
          headers: { Origin: "https://attacker.example" },
        }),
      ),
    );
  } finally {
    if (previous === undefined) delete process.env.SHOPIFY_APP_URL;
    else process.env.SHOPIFY_APP_URL = previous;
  }
});

test("persistent concurrent rate limiting allows only the configured number of requests", async () => {
  const result = await Promise.allSettled(
    Array.from({ length: 12 }, () =>
      security.rateLimit("fixture-concurrency", 4, 3600000),
    ),
  );
  assert.equal(result.filter((item) => item.status === "fulfilled").length, 4);
  assert.equal(
    result.filter(
      (item) =>
        item.status === "rejected" &&
        item.reason instanceof Response &&
        item.reason.status === 429,
    ).length,
    8,
  );
});

test("demo worker persists one output, drops its temporary source, and expiry erases content", async () => {
  const tenant = await core.ensureShop("demo.myshopify.com");
  const source = await storage.savePrivate(Buffer.from("source-fixture"));
  const job = await core.reserveGeneration(tenant.id, input("worker", source));
  assert.equal(await worker.workerTick(), true);
  const completed = await db.generationJob.findUniqueOrThrow({
    where: { id: job.id },
  });
  assert.equal(completed.status, "succeeded");
  assert.equal(completed.sourceKey, null);
  assert.ok(completed.outputKey);
  await missing(storage.storagePath(source));
  assert.match(
    (await readFile(storage.storagePath(completed.outputKey!))).toString(),
    /SAMPLE PREVIEW/,
  );
  await db.generationJob.update({
    where: { id: job.id },
    data: { expiresAt: new Date(Date.now() - 1) },
  });
  await worker.cleanupExpired();
  await missing(storage.storagePath(completed.outputKey!));
  const expired = await db.generationJob.findUniqueOrThrow({
    where: { id: job.id },
  });
  assert.equal(expired.outputKey, null);
  assert.equal(expired.inputJson, "{}");
  assert.equal(await db.usageEvent.count(), 1);
});

test("worker storage failure after provider success holds reservation for reconciliation", async () => {
  const tenant = await core.ensureShop("demo.myshopify.com");
  const job = await core.reserveGeneration(tenant.id, input("storage-failed"));
  const blocked = join(temporary, "not-a-directory");
  await writeFile(blocked, "fixture");
  process.env.PRIVATE_STORAGE_PATH = blocked;
  await worker.workerTick();
  const failed = await db.generationJob.findUniqueOrThrow({
    where: { id: job.id },
  });
  assert.equal(failed.status, "uncertain");
  assert.equal(await db.usageEvent.count(), 0);
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: job.periodId } }))
      .reserved,
    1,
  );
});

test("crash recovery removes temporary photo while retaining unknown reservation", async () => {
  const tenant = await core.ensureShop("demo.myshopify.com");
  const source = await storage.savePrivate(Buffer.from("source-fixture"));
  const job = await core.reserveGeneration(tenant.id, input("crashed", source));
  await core.claimGeneration();
  await db.generationJob.update({
    where: { id: job.id },
    data: { claimedAt: new Date(Date.now() - 11 * 60000) },
  });
  await worker.cleanupExpired();
  const current = await db.generationJob.findUniqueOrThrow({
    where: { id: job.id },
  });
  assert.equal(current.status, "uncertain");
  assert.equal(current.sourceKey, null);
  await missing(storage.storagePath(source));
  assert.equal(
    (await db.usagePeriod.findUniqueOrThrow({ where: { id: job.periodId } }))
      .reserved,
    1,
  );
  assert.equal(await worker.workerTick(), false);
});

test("cleanup guards respect a refreshed heartbeat and expired queued jobs cannot start", async () => {
  const tenant = await core.ensureShop("demo.myshopify.com");
  const job = await core.reserveGeneration(tenant.id, input("heartbeat"));
  const claimed = await core.claimGeneration();
  assert.ok(claimed);
  await db.generationJob.update({
    where: { id: job.id },
    data: { claimedAt: new Date(claimed.claimedAt!.getTime() + 1000) },
  });
  const preserved = await core.failGeneration(
    job.id,
    "Old cleanup snapshot",
    true,
    { status: "running", claimedAt: claimed.claimedAt },
  );
  assert.equal(preserved.status, "running");
  await core.failGeneration(job.id, "Fixture complete");
  const expired = await core.reserveGeneration(
    tenant.id,
    input("queued-expired"),
  );
  await db.generationJob.update({
    where: { id: expired.id },
    data: { expiresAt: new Date(Date.now() - 1) },
  });
  assert.equal(await core.claimGeneration(), null);
  await worker.cleanupExpired();
  assert.equal(
    (await db.generationJob.findUniqueOrThrow({ where: { id: expired.id } }))
      .status,
    "failed",
  );
});

test("redaction stops work and deletes tenant images and rows", async () => {
  const tenant = await core.ensureShop("demo.myshopify.com");
  const source = await storage.savePrivate(Buffer.from("source-fixture"));
  await core.reserveGeneration(tenant.id, input("redact", source));
  await core.claimGeneration();
  await webhooks.redactShop(tenant.domain);
  await missing(storage.storagePath(source));
  assert.equal(await db.shop.count(), 0);
  assert.equal(await db.generationJob.count(), 0);
});

test("retention erases expired failed and uncertain metadata even when no image file exists", async () => {
  const tenant = await core.ensureShop("demo.myshopify.com");
  const failed = await core.reserveGeneration(tenant.id, input("metadata-failed"));
  await core.failGeneration(failed.id, "Known provider rejection");
  const uncertain = await core.reserveGeneration(tenant.id, input("metadata-uncertain"));
  await core.claimGeneration();
  await core.failGeneration(uncertain.id, "Unknown provider result", true);
  await db.generationJob.updateMany({ where: { shopId: tenant.id }, data: { expiresAt: new Date(Date.now() - 1) } });
  await worker.cleanupExpired();
  const records = await db.generationJob.findMany({ where: { shopId: tenant.id } });
  assert.equal(records.length, 2);
  for (const job of records) { assert.equal(job.prompt, "[expired]"); assert.equal(job.inputJson, "{}"); }
  assert.equal(records.find(job => job.id === uncertain.id)?.status, "uncertain");
  assert.equal((await db.usagePeriod.findUniqueOrThrow({ where: { id: uncertain.periodId } })).reserved, 1);
  assert.equal(await db.usageEvent.count(), 0);
});

test("demo admission and cleanup cannot mutate an installed real store's jobs", async () => {
  const tenant = await core.ensureShop("real-store.myshopify.com");
  await assert.rejects(core.reserveGeneration(tenant.id, input("reject-live")), (error: unknown) => error instanceof core.AppError && error.code === "DEMO_SHOP_ONLY");
  const period = await db.usagePeriod.create({ data: { shopId: tenant.id, start: tenant.periodStart, end: tenant.periodEnd, reserved: 2 } });
  const source = await storage.savePrivate(Buffer.from("real-store-source-fixture"));
  const running = await db.generationJob.create({ data: { shopId: tenant.id, periodId: period.id, idempotencyKey: "live-running", status: "running", claimedAt: new Date(Date.now() - 11 * 60000), expiresAt: new Date(Date.now() - 1), sourceKey: source, prompt: "Real store prompt fixture", style: "minimal", inputJson: "{\"live\":true}" } });
  await db.generationJob.create({ data: { shopId: tenant.id, periodId: period.id, idempotencyKey: "live-queued", status: "queued", expiresAt: new Date(Date.now() + 60000), prompt: "Real store prompt fixture", style: "minimal", inputJson: "{\"live\":true}" } });
  assert.equal(await worker.workerTick(), false);
  await worker.cleanupExpired();
  const preserved = await db.generationJob.findUniqueOrThrow({ where: { id: running.id } });
  assert.equal(preserved.status, "running"); assert.equal(preserved.sourceKey, source); assert.equal(preserved.prompt, running.prompt);
  await access(storage.storagePath(source));
  await assert.rejects(core.completeGeneration(running.id, "fixture-output"), (error: unknown) => error instanceof core.AppError && error.code === "DEMO_SHOP_ONLY");
  assert.equal((await db.usagePeriod.findUniqueOrThrow({ where: { id: period.id } })).reserved, 2);
  assert.equal(await db.usageEvent.count(), 0);
});

test("preview errors preserve quota guidance and hide raw database or storage details", async () => {
  const { previewFailure } = await import("../app/services/preview-errors.server");
  const internal = previewFailure(new Error("database-url=fixture-secret; storage=/private/customer.png"));
  assert.equal(internal.status, 500); assert.doesNotMatch(internal.error, /fixture-secret|customer.png|database-url/);
  const quota = previewFailure(new core.AppError("Your store's image limit has been reached.", "IMAGE_LIMIT", 403));
  assert.equal(quota.status, 403); assert.match(quota.error, /image limit/);
});

test("public proxy converts missing generation setup into safe503 JSON and preserves explicit errors", async () => {
  const { publicProxyBoundary } = await import("../app/services/public-proxy.server");
  const { requiredEnv } = await import("../app/services/config.server");
  const previous = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const unavailable = await publicProxyBoundary(async () => { requiredEnv("OPENAI_API_KEY"); });
    assert.ok(unavailable && typeof unavailable === "object" && "data" in unavailable);
    assert.equal(unavailable.init?.status, 503);
    assert.doesNotMatch(unavailable.data.error, /OPENAI|API_KEY|Configure|stack|secret/);
    assert.equal(new Headers(unavailable.init?.headers).get("Cache-Control"), "no-store");
  } finally { if (previous === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous; }
  const explicit = new Response("Select an available product.", { status: 409 });
  await assert.rejects(publicProxyBoundary(async () => { throw explicit; }), (error: unknown) => error === explicit);
  const quota = await publicProxyBoundary(async () => { throw new core.AppError("Your image allowance is exhausted.", "IMAGE_LIMIT", 403); });
  assert.equal(quota.init?.status, 403); assert.match(quota.data.error, /image allowance/);
  const internal = await publicProxyBoundary(async () => { throw new Error("fixture-database-password=private; stack details"); });
  assert.equal(internal.init?.status, 503); assert.doesNotMatch(internal.data.error, /password|private|stack/);
});


test("disabled storefront widgets return actionable JSON data for sessions and generation without changing merchant controls", async () => {
  const proxy = await import("../app/routes/proxy.style");
  const shop = await core.ensureShop("demo.myshopify.com", "Disabled widget fixture");
  await db.shop.update({ where: { id: shop.id }, data: { widgetEnabled: false, imageLimit: 0 } });
  const url = new URL("http://localhost/proxy/style?intent=session");
  for (const method of ["GET", "POST"]) {
    const args = {
      request: new Request(url, { method }),
      url,
      pattern: url.pathname,
      params: {},
      context: {},
    };
    const result = method === "GET" ? await proxy.loader(args) : await proxy.action(args);
    assert.ok(result && !(result instanceof Response) && "data" in result);
    assert.equal(result.init?.status, 403);
    assert.ok("error" in result.data);
    assert.match(result.data.error, /turned off/);
    assert.match(result.data.error, /store owner.*Widget settings/);
    assert.doesNotMatch(result.data.error, /temporarily unavailable|stack|secret|token/);
    assert.equal(new Headers(result.init?.headers).get("Cache-Control"), "no-store");
  }
  const unchanged = await db.shop.findUniqueOrThrow({ where: { id: shop.id } });
  assert.equal(unchanged.widgetEnabled, false);
  assert.equal(unchanged.imageLimit, 0);
  assert.equal(await db.generationJob.count(), 0);
  await db.shop.update({ where: { id: shop.id }, data: { widgetEnabled: true } });
  const enabled = await proxy.loader({ request: new Request(url), url, pattern: url.pathname, params: {}, context: {} });
  assert.ok(enabled && !(enabled instanceof Response) && "data" in enabled && "token" in enabled.data);
  assert.equal(typeof enabled.data.token, "string");
  assert.equal((await db.shop.findUniqueOrThrow({ where: { id: shop.id } })).imageLimit, 0);
});
