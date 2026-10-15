import assert from "node:assert/strict";
import { before, beforeEach, after, test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";

let temporary: string;
let db: (typeof import("../app/db.server"))["default"];
let settings: typeof import("../app/services/ai-provider-settings.server");
const model = "gpt-image-2.5-sunburst",
  googleModel = "gemini-3.1-flash-image";
const storedKey = "fixture-stored-openai-key",
  googleKey = "fixture-stored-google-key";
const fixtureKey = "41".repeat(32);
before(async () => {
  await mkdir(resolve("work"), { recursive: true });
  temporary = await mkdtemp(join(resolve("work"), "ai-settings-db-"));
  const file = join(temporary, "test.sqlite");
  await writeFile(file, "");
  process.env.DATABASE_URL = `file:${file.replaceAll("\\", "/")}`;
  process.env.NODE_ENV = "test";
  process.env.DEMO_MODE = "false";
  process.env.SESSION_ENCRYPTION_KEY = fixtureKey;
  const result = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  db = (await import("../app/db.server")).default;
  settings = await import("../app/services/ai-provider-settings.server");
});
beforeEach(async () => {
  await db.aIProviderSettings.deleteMany();
  await db.aIProviderCredential.deleteMany();
  await db.auditLog.deleteMany();
  process.env.SESSION_ENCRYPTION_KEY = fixtureKey;
  process.env.DEMO_MODE = "false";
  process.env.OPENAI_API_KEY = "fixture-environment-openai-key";
  process.env.OPENAI_IMAGE_MODEL = model;
  process.env.OPENAI_IMAGE_QUALITY = "medium";
  delete process.env.GEMINI_API_KEY;
});
after(async () => {
  await db?.$disconnect();
  if (temporary) {
    assert.ok(resolve(temporary).startsWith(resolve("work") + sep));
    await rm(temporary, { recursive: true, force: true });
  }
});
const save = (expectedVersion = 0) =>
  settings.saveAISettings(
    {
      expectedVersion,
      provider: "openai",
      model,
      preset: "fast",
      keyAction: "replace",
      apiKey: storedKey,
    },
    "operator",
  );

test("legacy environment selection is preserved and summaries expose only key presence", async () => {
  const summary = await settings.getAISettingsSummary();
  assert.equal(summary.version, 0);
  assert.equal(summary.source, "environment");
  assert.equal(summary.model, model);
  assert.equal(summary.preset, "balanced");
  assert.equal(summary.configured, true);
  assert.equal(summary.providers[0].keySource, "environment");
  assert.ok(!JSON.stringify(summary).includes(process.env.OPENAI_API_KEY!));
  const config = await settings.resolveImageProviderConfig();
  assert.equal(config.quality, "medium");
  assert.ok(Object.isFrozen(config));
});

test("provider keys remain encrypted, separate, and retained across switches; blank replacement keeps", async () => {
  await save();
  const row = await db.aIProviderCredential.findUniqueOrThrow({
    where: { provider: "openai" },
  });
  assert.match(row.keyEncrypted!, /^ai:v1:/);
  assert.ok(!row.keyEncrypted!.includes(storedKey));
  const before = await settings.resolveImageProviderConfig();
  assert.equal(before.apiKey, storedKey);
  assert.equal(before.quality, "low");
  await settings.saveAISettings(
    {
      expectedVersion: 1,
      provider: "gemini",
      model: googleModel,
      preset: "detail",
      keyAction: "replace",
      apiKey: googleKey,
    },
    "operator",
  );
  assert.equal((await settings.resolveImageProviderConfig()).apiKey, googleKey);
  await settings.saveAISettings(
    {
      expectedVersion: 2,
      provider: "openai",
      model,
      preset: "balanced",
      keyAction: "replace",
      apiKey: "  ",
    },
    "operator",
  );
  assert.equal((await settings.resolveImageProviderConfig()).apiKey, storedKey);
  assert.equal(
    (
      await db.aIProviderCredential.findUniqueOrThrow({
        where: { provider: "openai" },
      })
    ).keyEncrypted,
    row.keyEncrypted,
  );
  assert.equal(await db.aIProviderCredential.count(), 2);
  const audit = JSON.stringify(await db.auditLog.findMany());
  const summary = JSON.stringify(await settings.getAISettingsSummary());
  for (const secret of [storedKey, googleKey, process.env.OPENAI_API_KEY!]) {
    assert.ok(!audit.includes(secret));
    assert.ok(!summary.includes(secret));
  }
  assert.equal(before.apiKey, storedKey); // An in-flight snapshot cannot change.
  assert.equal(before.quality, "low");
});

test("explicit removal disables environment fallback and leaves the other provider untouched", async () => {
  await save();
  await settings.saveAISettings(
    {
      expectedVersion: 1,
      provider: "openai",
      model,
      preset: "fast",
      keyAction: "remove",
    },
    "operator",
  );
  assert.equal((await settings.getAISettingsSummary()).configured, false);
  assert.equal(
    (await settings.getAISettingsSummary()).providers[0].keySource,
    "none",
  );
  await assert.rejects(settings.resolveImageProviderConfig(), /not configured/);
  assert.equal(
    (
      await db.aIProviderCredential.findUniqueOrThrow({
        where: { provider: "openai" },
      })
    ).keyEncrypted,
    null,
  );
});

test("stale and simultaneous saves cannot replace newer settings or audit a rejected change", async () => {
  await save();
  await assert.rejects(
    save(0),
    (error: unknown) =>
      !!error &&
      typeof error === "object" &&
      "status" in error &&
      error.status === 409,
  );
  const attempts = await Promise.allSettled([save(1), save(1)]);
  assert.equal(
    attempts.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal((await settings.getAISettingsSummary()).version, 2);
  assert.equal(await db.auditLog.count(), 2);
});

test("unsupported model and malformed key fail before changing configuration", async () => {
  for (const invalid of [
    "https://attacker.example/collect",
    "gpt-not-an-image-model",
    "models/../../secret",
  ]) {
    await assert.rejects(
      settings.saveAISettings(
        {
          expectedVersion: 0,
          provider: "openai",
          model: invalid,
          preset: "fast",
          keyAction: "keep",
        },
        "operator",
      ),
      /supported/,
    );
  }
  await assert.rejects(
    settings.saveAISettings(
      {
        expectedVersion: 0,
        provider: "openai",
        model,
        preset: "fast",
        keyAction: "replace",
        apiKey: "fixture\nAuthorization: secret",
      },
      "operator",
    ),
    /valid API key/,
  );
  assert.equal(await db.aIProviderSettings.count(), 0);
  assert.equal(await db.auditLog.count(), 0);
  process.env.OPENAI_IMAGE_MODEL = "arbitrary-environment-model";
  assert.equal((await settings.getAISettingsSummary()).configured, false);
  await assert.rejects(settings.resolveImageProviderConfig(), /not configured/);
});

test("tampered ciphertext, another provider, wrong key, and session-domain ciphertext fail closed", async () => {
  const encrypted = settings.sealAIProviderKey(
    storedKey,
    "openai",
    Buffer.from(fixtureKey, "hex"),
  );
  assert.equal(
    settings.openAIProviderKey(
      encrypted,
      "openai",
      Buffer.from(fixtureKey, "hex"),
    ),
    storedKey,
  );
  assert.throws(
    () =>
      settings.openAIProviderKey(
        encrypted,
        "gemini",
        Buffer.from(fixtureKey, "hex"),
      ),
    /not configured/,
  );
  assert.throws(
    () => settings.openAIProviderKey(encrypted, "openai", Buffer.alloc(32, 9)),
    /not configured/,
  );
  const parts = encrypted.split(":");
  parts[3] = Buffer.alloc(16).toString("base64url");
  assert.throws(
    () =>
      settings.openAIProviderKey(
        parts.join(":"),
        "openai",
        Buffer.from(fixtureKey, "hex"),
      ),
    /not configured/,
  );
  assert.throws(
    () =>
      settings.openAIProviderKey(
        encrypted.replace(/^ai:/, "enc:"),
        "openai",
        Buffer.from(fixtureKey, "hex"),
      ),
    /not configured/,
  );
  await save();
  process.env.SESSION_ENCRYPTION_KEY = "99".repeat(32);
  const summary = await settings.getAISettingsSummary();
  assert.equal(summary.configured, false);
  assert.equal(summary.providers[0].keySource, "none");
  await assert.rejects(settings.resolveImageProviderConfig(), /not configured/);
});

test("connection validation sends one fixed-host metadata GET with header-only key, and redacts failures", async () => {
  let calls = 0;
  const result = await settings.testAIProviderConnection(
    {
      provider: "gemini",
      model: googleModel,
      keyAction: "replace",
      apiKey: googleKey,
    },
    async (url, init) => {
      calls++;
      assert.equal(
        String(url),
        `https://generativelanguage.googleapis.com/v1beta/models/${googleModel}`,
      );
      assert.equal(init?.method, "GET");
      assert.equal(init?.redirect, "error");
      assert.equal(init?.body, undefined);
      assert.equal(new Headers(init?.headers).get("x-goog-api-key"), googleKey);
      return Response.json({ name: `models/${googleModel}` });
    },
  );
  assert.equal(calls, 1);
  assert.equal(result.ok, true);
  assert.match(result.message, /separate preview test/);
  const failed = await settings.testAIProviderConnection(
    { provider: "openai", model },
    async () => {
      throw new Error("unsafe raw body " + storedKey);
    },
  );
  assert.equal(failed.ok, false);
  assert.ok(!failed.message.includes(storedKey));
  assert.equal(await db.auditLog.count(), 0);
});
