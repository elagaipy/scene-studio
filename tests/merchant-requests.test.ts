import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, mock, test } from "node:test";

const repository = fileURLToPath(new URL("../", import.meta.url));
const originalCwd = process.cwd();
let directory: string;
let db: (typeof import("../app/db.server"))["default"];
let service: typeof import("../app/services/merchant-requests.server");
let storage: typeof import("../app/services/storage.server");
let shopId: string;
let otherShopId: string;
let periodId: string;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "scene-merchant-requests-"));
  await mkdir(join(directory, "prisma"));
  await mkdir(join(directory, "node_modules"));
  await writeFile(join(directory, "package.json"), '{"private":true}');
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
  process.chdir(directory);
  process.env.DATABASE_URL = `file:${join(directory, "test.sqlite").replaceAll("\\", "/")}`;
  process.env.PRIVATE_STORAGE_PATH = join(directory, "private");
  process.env.DEMO_MODE = "true";
  process.env.NODE_ENV = "test";
  const migration = spawnSync(
    process.execPath,
    [
      join(repository, "node_modules/prisma/build/index.js"),
      "migrate",
      "deploy",
    ],
    { cwd: directory, env: process.env, encoding: "utf8", timeout: 120_000 },
  );
  assert.equal(migration.status, 0, migration.stdout + migration.stderr);
  mock.method(globalThis, "fetch", async () =>
    assert.fail("Request history tests must not make network calls"),
  );
  db = (await import("../app/db.server")).default;
  service = await import("../app/services/merchant-requests.server");
  storage = await import("../app/services/storage.server");
});

beforeEach(async () => {
  await db.shop.deleteMany();
  const dates = {
    periodStart: new Date(),
    periodEnd: new Date(Date.now() + 86_400_000),
  };
  shopId = (
    await db.shop.create({
      data: { domain: "demo.myshopify.com", name: "Fixture", ...dates },
    })
  ).id;
  otherShopId = (
    await db.shop.create({
      data: { domain: "other-fixture.myshopify.com", name: "Other", ...dates },
    })
  ).id;
  periodId = (
    await db.usagePeriod.create({
      data: { shopId, start: dates.periodStart, end: dates.periodEnd },
    })
  ).id;
});

after(async () => {
  await db?.$disconnect();
  mock.restoreAll();
  process.chdir(originalCwd);
  if (directory) {
    assert.ok(directory.startsWith(join(tmpdir(), "scene-merchant-requests-")));
    await rm(directory, { recursive: true, force: true });
  }
});

const jobData = () => ({
  shopId,
  periodId,
  idempotencyKey: randomUUID(),
  prompt: "A private customer scene",
  style: "minimal",
  inputJson: JSON.stringify({
    kind: "shopper",
    aiProvider: "openai",
    tableWidth: 120,
    consent: true,
    hasTablePhoto: true,
    photoHash: "private-hash",
    aiConfigVersion: 99,
    products: [
      {
        variantId: "gid://shopify/ProductVariant/123",
        title: "Ivory plate",
        quantity: 2,
        imageUrl: "https://cdn.shopify.com/fixture.png",
      },
    ],
  }),
  previewTokenHash: "private-preview-hash",
  expiresAt: new Date(Date.now() + 60_000),
});

const status = (expected: number) => (error: unknown) =>
  error instanceof Response && error.status === expected;

test("merchant sees retained collected fields without internal capabilities or storage keys", async () => {
  const sourceKey = await storage.savePrivate(Buffer.from("fixture-photo"));
  const job = await db.generationJob.create({
    data: { ...jobData(), sourceKey },
  });
  const detail = await service.getMerchantRequest(shopId, job.id);
  assert.equal(detail.details?.prompt, "A private customer scene");
  assert.equal(detail.details?.kind, "Shopper preview");
  assert.equal(detail.details?.tableWidth, 120);
  assert.equal(detail.details?.photoConsent, true);
  assert.equal(detail.details?.sourceAvailable, true);
  assert.deepEqual(detail.details?.products, [
    {
      variantId: "gid://shopify/ProductVariant/123",
      title: "Ivory plate",
      quantity: 2,
    },
  ]);
  assert.doesNotMatch(
    JSON.stringify(detail),
    /private-hash|private-preview-hash|photoHash|aiConfigVersion|idempotencyKey|sourceKey|outputKey/,
  );
  assert.ok(!JSON.stringify(detail).includes(sourceKey));
});

test("other tenants and invalid IDs cannot retrieve details or private media", async () => {
  const job = await db.generationJob.create({ data: jobData() });
  await assert.rejects(
    service.getMerchantRequest(otherShopId, job.id),
    status(404),
  );
  await assert.rejects(
    service.merchantRequestMedia(otherShopId, job.id, "source"),
    status(404),
  );
  await assert.rejects(
    service.getMerchantRequest(shopId, "../private"),
    status(404),
  );
  await assert.rejects(
    service.merchantRequestMedia(shopId, job.id, "../source"),
    status(404),
  );
});

test("expired request content is hidden even when cleanup has not run", async () => {
  const sourceKey = await storage.savePrivate(Buffer.from("fixture-photo"));
  const job = await db.generationJob.create({
    data: { ...jobData(), sourceKey, expiresAt: new Date(Date.now() - 1) },
  });
  const detail = await service.getMerchantRequest(shopId, job.id);
  assert.equal(detail.retained, false);
  assert.equal(detail.details, null);
  assert.doesNotMatch(
    JSON.stringify(detail),
    /private customer|Ivory|120|private-hash/,
  );
  await assert.rejects(
    service.merchantRequestMedia(shopId, job.id, "source"),
    status(410),
  );
});

test("redacted records cannot serve remaining files before scheduled expiry", async () => {
  const sourceKey = await storage.savePrivate(Buffer.from("fixture-photo"));
  const job = await db.generationJob.create({
    data: { ...jobData(), sourceKey, prompt: "[deleted]" },
  });
  assert.equal(
    (await service.getMerchantRequest(shopId, job.id)).details,
    null,
  );
  await assert.rejects(
    service.merchantRequestMedia(shopId, job.id, "source"),
    status(410),
  );
});

test("private media has no-store headers and source deletion is respected", async () => {
  const sourceKey = await storage.savePrivate(Buffer.from("fixture-photo"));
  const job = await db.generationJob.create({
    data: { ...jobData(), sourceKey },
  });
  const response = await service.merchantRequestMedia(shopId, job.id, "source");
  assert.equal(await response.text(), "fixture-photo");
  assert.match(response.headers.get("cache-control") || "", /no-store/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(
    response.headers.get("content-security-policy"),
    "default-src 'none'; sandbox",
  );
  await storage.deletePrivate(sourceKey);
  await assert.rejects(
    service.merchantRequestMedia(shopId, job.id, "source"),
    status(410),
  );
});

test("output must have completed successfully before it can be served", async () => {
  const outputKey = await storage.savePrivate(Buffer.from("fixture-output"));
  const job = await db.generationJob.create({
    data: { ...jobData(), outputKey, status: "running" },
  });
  await assert.rejects(
    service.merchantRequestMedia(shopId, job.id, "output"),
    status(410),
  );
  await db.generationJob.update({
    where: { id: job.id },
    data: { status: "succeeded" },
  });
  assert.equal(
    await (await service.merchantRequestMedia(shopId, job.id, "output")).text(),
    "fixture-output",
  );
});

test("history can page through every request and rejects another shop's cursor", async () => {
  for (let index = 0; index < 53; index++)
    await db.generationJob.create({ data: jobData() });
  const first = await service.listMerchantRequests(shopId);
  assert.equal(first.jobs.length, 50);
  assert.ok(first.nextCursor);
  const second = await service.listMerchantRequests(shopId, first.nextCursor);
  assert.equal(second.jobs.length, 3);
  assert.equal(second.nextCursor, null);
  assert.equal(
    new Set([...first.jobs, ...second.jobs].map((job) => job.id)).size,
    53,
  );
  assert.deepEqual((await service.listMerchantRequests(otherShopId)).jobs, []);
  await assert.rejects(
    service.listMerchantRequests(otherShopId, first.nextCursor),
    status(404),
  );
  assert.doesNotMatch(
    JSON.stringify(first),
    /private customer|inputJson|photoHash/,
  );
});

test("malformed legacy input is handled without exposing arbitrary JSON", async () => {
  const job = await db.generationJob.create({
    data: {
      ...jobData(),
      inputJson:
        '{"products":[null,{"quantity":-1,"variantId":"javascript:secret"}],"tableWidth":"secret","unexpected":"secret"}',
    },
  });
  const detail = await service.getMerchantRequest(shopId, job.id);
  assert.deepEqual(detail.details?.products, []);
  assert.equal(detail.details?.tableWidth, null);
  assert.doesNotMatch(JSON.stringify(detail), /secret|unexpected/);
});

test("media route derives ownership from authenticated merchant rather than query parameters", async () => {
  const other = await db.shop.findUniqueOrThrow({ where: { id: otherShopId } });
  const otherPeriod = await db.usagePeriod.create({
    data: {
      shopId: otherShopId,
      start: other.periodStart,
      end: other.periodEnd,
    },
  });
  const sourceKey = await storage.savePrivate(Buffer.from("other-store-photo"));
  const job = await db.generationJob.create({
    data: {
      ...jobData(),
      shopId: otherShopId,
      periodId: otherPeriod.id,
      sourceKey,
    },
  });
  const { loader } = await import("../app/routes/app.request-media.$id");
  const url = new URL(
    `http://localhost/app/request-media/${job.id}?kind=source&shop=${other.domain}`,
  );
  await assert.rejects(
    loader({
      request: new Request(url),
      url,
      pattern: "/app/request-media/:id",
      params: { id: job.id },
      context: {},
    }),
    status(404),
  );
});
