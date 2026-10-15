import assert from "node:assert/strict";
import { scryptSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import type { ActionFunctionArgs } from "react-router";

const origin = "https://ai-settings.example.test";
const password = "isolated-ai-actions-password";
const openaiKey = "sk-fixture-operator-action-private-key";
const geminiKey = "gemini-fixture-operator-action-private-key";
const environmentKey = "sk-fixture-environment-private-key";
const encryptionKey = "71".repeat(32);
const originalFetch = globalThis.fetch;
let directory: string;
let db: (typeof import("../app/db.server"))["default"];
let security: typeof import("../app/services/security.server");
let settings: typeof import("../app/services/ai-provider-settings.server");
let page: typeof import("../app/services/operator-ai-page.server");
let cookie: string;
let networkAttempts = 0;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "scene-ai-actions-"));
  const database = join(directory, "test.sqlite");
  await writeFile(database, "");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  process.env.NODE_ENV = "production";
  process.env.DEMO_MODE = "false";
  process.env.SHOPIFY_APP_URL = origin;
  process.env.OPERATOR_SESSION_SECRET = "isolated-ai-actions-session-secret";
  process.env.OPERATOR_PASSWORD_HASH = `fixture:${scryptSync(password, "fixture", 64).toString("hex")}`;
  process.env.SESSION_ENCRYPTION_KEY = encryptionKey;
  const migration = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    {
      env: process.env,
      encoding: "utf8",
    },
  );
  assert.equal(migration.status, 0, migration.stdout + migration.stderr);
  db = (await import("../app/db.server")).default;
  security = await import("../app/services/security.server");
  settings = await import("../app/services/ai-provider-settings.server");
  page = await import("../app/services/operator-ai-page.server");
  cookie = (await security.createOperatorSession()).split(";")[0];
});

beforeEach(async () => {
  await db.auditLog.deleteMany();
  await db.aIProviderSettings.deleteMany();
  await db.aIProviderCredential.deleteMany();
  await db.rateLimitBucket.deleteMany();
  process.env.SESSION_ENCRYPTION_KEY = encryptionKey;
  process.env.OPENAI_API_KEY = environmentKey;
  process.env.OPENAI_IMAGE_MODEL = "gpt-image-2.5-sunburst";
  process.env.OPENAI_IMAGE_QUALITY = "medium";
  delete process.env.GEMINI_API_KEY;
  networkAttempts = 0;
  globalThis.fetch = async () => {
    networkAttempts += 1;
    throw new Error(
      "External requests are forbidden in operator AI action tests.",
    );
  };
});

after(async () => {
  globalThis.fetch = originalFetch;
  await db?.$disconnect();
  if (directory) {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith("scene-ai-actions-"));
    await rm(directory, { recursive: true, force: true });
  }
});

function args(
  fields?: Record<string, string>,
  headers: Record<string, string> = {},
): ActionFunctionArgs {
  const url = new URL("/operator/ai", origin);
  return {
    request: new Request(url, {
      method: fields ? "POST" : "GET",
      headers: {
        Cookie: cookie,
        ...(fields ? { Origin: origin } : {}),
        ...headers,
      },
      ...(fields ? { body: new URLSearchParams(fields) } : {}),
    }),
    url,
    pattern: url.pathname,
    params: {},
    context: {},
  };
}

function fields(
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    intent: "save",
    provider: "openai",
    model: "gpt-image-2.5-sunburst",
    preset: "fast",
    keyAction: "replace",
    apiKey: openaiKey,
    password,
    version: "0",
    actor: "forged-actor",
    ...overrides,
  };
}

function assertPrivateResponse(
  result: { data: unknown; init?: ResponseInit | null },
  otherSecrets: string[] = [],
) {
  const headers = new Headers(result.init?.headers);
  const serialized = JSON.stringify({
    data: result.data,
    headers: [...headers],
  });
  for (const secret of [
    password,
    openaiKey,
    geminiKey,
    environmentKey,
    encryptionKey,
    ...otherSecrets,
  ]) {
    assert.ok(
      !serialized.includes(secret),
      "Sensitive submitted data must not appear in response data or headers.",
    );
  }
  assert.match(headers.get("Cache-Control") || "", /no-store/);
  assert.match(headers.get("Cache-Control") || "", /private/);
  assert.equal(headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(headers.get("X-Frame-Options"), "DENY");
  assert.equal(headers.get("Set-Cookie"), null);
  assert.equal(headers.get("Location"), null);
  return serialized;
}

async function assertUnchanged() {
  assert.equal(await db.aIProviderSettings.count(), 0);
  assert.equal(await db.aIProviderCredential.count(), 0);
  assert.equal(await db.auditLog.count(), 0);
  assert.equal(networkAttempts, 0);
}

test("AI settings loader and action reject missing or forged operator sessions", async () => {
  for (const value of ["", "__scene_operator=forged-session"]) {
    for (const operation of [
      () => page.loader(args(undefined, { Cookie: value })),
      () => page.action(args(fields(), { Cookie: value })),
    ]) {
      await assert.rejects(
        operation,
        (error: unknown) =>
          error instanceof Response &&
          error.status === 302 &&
          error.headers.get("Location") === "/operator/login",
      );
    }
  }
  await assertUnchanged();
});

test("AI settings mutations reject missing and cross-origin CSRF headers", async () => {
  for (const value of ["", "https://attacker.example", "null"]) {
    await assert.rejects(
      () => page.action(args(fields(), { Origin: value })),
      (error: unknown) => error instanceof Response && error.status === 403,
    );
  }
  await assertUnchanged();
});

test("AI settings require the current password for saving and testing connections", async () => {
  for (const intent of ["save", "test"]) {
    for (const value of ["", "incorrect-fixture-password", "x".repeat(1025)]) {
      const result = await page.action(
        args(fields({ intent, password: value })),
      );
      assert.equal(result.init?.status, 401);
      assert.equal(result.data.field, "password");
      assertPrivateResponse(result, value ? [value] : []);
    }
  }
  await assertUnchanged();
});

test("document navigation submissions are rejected without reflecting credentials", async () => {
  const cases: Record<string, string>[] = [
    { Accept: "text/html,application/xhtml+xml" },
    { "Sec-Fetch-Mode": "navigate" },
  ];
  for (const headers of cases) {
    const result = await page.action(args(fields(), headers));
    assert.equal(result.init?.status, 409);
    assertPrivateResponse(result);
  }
  await assertUnchanged();
});

test("chunked requests exceeding the body cap are cancelled and safely rejected", async () => {
  let cancelled = false;
  const chunks = [
    new TextEncoder().encode(new URLSearchParams(fields()).toString()),
    new Uint8Array(8000).fill(97),
    new Uint8Array(8000).fill(98),
  ];
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunks.shift() ?? new Uint8Array(8000));
    },
    cancel() {
      cancelled = true;
    },
  });
  const input = args();
  input.request = new Request(input.request.url, {
    method: "POST",
    headers: {
      Cookie: cookie,
      Origin: origin,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
    duplex: "half",
  } as RequestInit);
  assert.equal(input.request.headers.get("Content-Length"), null);
  const result = await page.action(input);
  assert.equal(result.init?.status, 413);
  assert.equal(cancelled, true);
  assertPrivateResponse(result);
  await assertUnchanged();
});

test("invalid provider settings and supplied keys never write or reflect input", async () => {
  const cases: Record<string, string>[] = [
    { provider: "unknown" },
    { model: "unsupported-fixture-model" },
    { preset: "unlimited" },
    { version: "-1" },
    { version: "9007199254740992" },
    { keyAction: "unknown" },
    { apiKey: "invalid key with spaces" },
    { keyAction: "keep" },
  ];
  for (const overrides of cases) {
    const result = await page.action(args(fields(overrides)));
    assert.equal(result.init?.status, 400);
    assertPrivateResponse(result, [
      "invalid key with spaces",
      "unsupported-fixture-model",
    ]);
  }
  await assertUnchanged();
});

test("saving encrypts provider credentials and returns only a safe summary", async () => {
  const result = await page.action(args(fields()));
  assert.equal(result.init?.status, 200);
  assert.equal(result.data.saved, true);
  assertPrivateResponse(result);
  const saved = await db.aIProviderSettings.findUniqueOrThrow({
    where: { id: "global" },
  });
  const credential = await db.aIProviderCredential.findUniqueOrThrow({
    where: { provider: "openai" },
  });
  assert.equal(saved.version, 1);
  assert.equal(saved.preset, "fast");
  assert.ok(credential.keyEncrypted?.startsWith("ai:v1:"));
  assert.ok(!credential.keyEncrypted?.includes(openaiKey));
  assert.equal(
    settings.openAIProviderKey(credential.keyEncrypted!, "openai"),
    openaiKey,
  );
  assert.throws(() =>
    settings.openAIProviderKey(credential.keyEncrypted!, "gemini"),
  );
  const audit = await db.auditLog.findFirstOrThrow();
  assert.equal(audit.actor, "owner");
  assert.ok(!audit.details.includes(openaiKey));
  assert.ok(!audit.details.includes(password));
  const loaded = await page.loader(args());
  assert.equal(loaded.data.settings.configured, true);
  assert.equal(
    loaded.data.settings.providers.find((entry) => entry.id === "openai")
      ?.keySource,
    "stored",
  );
  assertPrivateResponse(loaded, [credential.keyEncrypted!]);
  assert.equal(networkAttempts, 0);
});

test("stale settings submissions cannot replace the current key or selection", async () => {
  await page.action(args(fields()));
  const staleKey = "sk-stale-fixture-key-that-must-not-be-stored";
  const result = await page.action(
    args(fields({ apiKey: staleKey, preset: "detail" })),
  );
  assert.equal(result.init?.status, 409);
  assertPrivateResponse(result, [staleKey]);
  const saved = await db.aIProviderSettings.findUniqueOrThrow({
    where: { id: "global" },
  });
  assert.equal(saved.version, 1);
  assert.equal(saved.preset, "fast");
  const credential = await db.aIProviderCredential.findUniqueOrThrow({
    where: { provider: "openai" },
  });
  assert.equal(
    settings.openAIProviderKey(credential.keyEncrypted!, "openai"),
    openaiKey,
  );
  assert.equal(await db.auditLog.count(), 1);
  assert.equal(networkAttempts, 0);
});

test("removing a key requires confirmation and disables environment fallback", async () => {
  await page.action(args(fields()));
  const removal = fields({ version: "1", keyAction: "remove", apiKey: "" });
  const denied = await page.action(args(removal));
  assert.equal(denied.init?.status, 400);
  assert.equal(denied.data.field, "apiKey");
  assertPrivateResponse(denied);
  assert.ok(
    (
      await db.aIProviderCredential.findUniqueOrThrow({
        where: { provider: "openai" },
      })
    ).keyEncrypted,
  );
  const removed = await page.action(args({ ...removal, confirmRemove: "yes" }));
  assert.equal(removed.init?.status, 200);
  assertPrivateResponse(removed);
  const credential = await db.aIProviderCredential.findUniqueOrThrow({
    where: { provider: "openai" },
  });
  assert.equal(credential.keyEncrypted, null);
  assert.equal(credential.disableEnvFallback, true);
  const loaded = await page.loader(args());
  assert.equal(loaded.data.settings.configured, false);
  assert.equal(
    loaded.data.settings.providers.find((entry) => entry.id === "openai")
      ?.keySource,
    "none",
  );
  assertPrivateResponse(loaded);
  assert.equal(networkAttempts, 0);
});

test("Google activation requires paid-project confirmation and preserves other provider keys", async () => {
  await page.action(args(fields()));
  const google = fields({
    version: "1",
    provider: "gemini",
    model: "gemini-nano-banana-2.1",
    apiKey: geminiKey,
  });
  const denied = await page.action(args(google));
  assert.equal(denied.init?.status, 400);
  assert.equal(denied.data.field, "apiKey");
  assertPrivateResponse(denied);
  assert.equal(await db.aIProviderCredential.count(), 1);
  const accepted = await page.action(
    args({ ...google, paidGoogleAccount: "yes" }),
  );
  assert.equal(accepted.init?.status, 200);
  assertPrivateResponse(accepted);
  const selected = await db.aIProviderSettings.findUniqueOrThrow({
    where: { id: "global" },
  });
  assert.equal(selected.provider, "gemini");
  assert.equal(selected.version, 2);
  const openai = await db.aIProviderCredential.findUniqueOrThrow({
    where: { provider: "openai" },
  });
  const googleCredential = await db.aIProviderCredential.findUniqueOrThrow({
    where: { provider: "gemini" },
  });
  assert.equal(
    settings.openAIProviderKey(openai.keyEncrypted!, "openai"),
    openaiKey,
  );
  assert.equal(
    settings.openAIProviderKey(googleCredential.keyEncrypted!, "gemini"),
    geminiKey,
  );
  assert.throws(() =>
    settings.openAIProviderKey(googleCredential.keyEncrypted!, "openai"),
  );
  assertPrivateResponse(await page.loader(args()), [
    openai.keyEncrypted!,
    googleCredential.keyEncrypted!,
  ]);
  assert.equal(networkAttempts, 0);
});

test("connection checks reject invalid models and keys before any provider request", async () => {
  const cases: Record<string, string>[] = [
    { model: "not-an-image-model" },
    { apiKey: "bad key" },
    { keyAction: "remove" },
  ];
  for (const overrides of cases) {
    const result = await page.action(
      args(fields({ intent: "test", ...overrides })),
    );
    assert.equal(result.init?.status, 400);
    assertPrivateResponse(result, ["bad key"]);
  }
  await assertUnchanged();
});

test("connection checks only request model metadata and never save or echo credentials", async () => {
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls += 1;
    assert.equal(
      String(input),
      "https://api.openai.com/v1/models/gpt-image-2.5-sunburst",
    );
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      `Bearer ${openaiKey}`,
    );
    assert.equal(init?.body, undefined);
    return Response.json({ id: "gpt-image-2.5-sunburst" });
  };
  const result = await page.action(args(fields({ intent: "test" })));
  assert.equal(result.init?.status, 200);
  assert.match(result.data.success || "", /metadata/);
  assertPrivateResponse(result);
  assert.equal(calls, 1);
  await assertUnchanged();
});

test("provider errors and malformed forms return safe JSON rather than submitted secrets", async () => {
  const providerError = `private-provider-error ${openaiKey} ${password}`;
  globalThis.fetch = async () => {
    throw new Error(providerError);
  };
  const failed = await page.action(args(fields({ intent: "test" })));
  assert.equal(failed.init?.status, 400);
  assertPrivateResponse(failed, [providerError]);
  const malformed = args();
  malformed.request = new Request(malformed.request.url, {
    method: "POST",
    headers: {
      Cookie: cookie,
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(fields()),
  });
  const rejected = await page.action(malformed);
  assert.equal(rejected.init?.status, 500);
  assertPrivateResponse(rejected);
  await assertUnchanged();
});

test("encryption configuration failures and rate limits leave credentials unchanged", async () => {
  process.env.SESSION_ENCRYPTION_KEY = "invalid-fixture-encryption-setting";
  const failed = await page.action(args(fields()));
  assert.equal(failed.init?.status, 503);
  assertPrivateResponse(failed, [process.env.SESSION_ENCRYPTION_KEY]);
  for (let index = 0; index < 12; index += 1) {
    const blocked = await page.action(
      args(fields({ password: "wrong-fixture-password" })),
    );
    assert.equal(blocked.init?.status, index < 11 ? 401 : 429);
    assertPrivateResponse(blocked);
  }
  await assertUnchanged();
});

test("local demo can view sanitized status but cannot save settings or check providers", async () => {
  const script = `
    import assert from "node:assert/strict";
    import db from "./app/db.server.ts";
    import { loader, action } from "./app/services/operator-ai-page.server.ts";
    globalThis.fetch = async () => { throw new Error("Demo must not send provider requests"); };
    const url = new URL("http://localhost:3019/operator/ai");
    const args = (fields) => ({request:new Request(url,{method:fields?"POST":"GET",headers:{Origin:url.origin},...(fields?{body:new URLSearchParams(fields)}:{})}),url,pattern:url.pathname,params:{},context:{}});
    try {
      const view = await loader(args());
      assert.equal(view.data.demo,true);
      assert.ok(!JSON.stringify(view.data).includes(${JSON.stringify(environmentKey)}));
      for (const intent of ["save","test"]) {
        const result=await action(args({intent,password:${JSON.stringify(password)},apiKey:${JSON.stringify(openaiKey)}}));
        assert.equal(result.init.status,403);
        assert.ok(!JSON.stringify(result.data).includes(${JSON.stringify(openaiKey)}));
      }
    } finally { await db.$disconnect(); }
  `;
  const child = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script],
    {
      env: {
        ...process.env,
        NODE_ENV: "development",
        DEMO_MODE: "true",
        SHOPIFY_APP_URL: "http://localhost:3019",
      },
      encoding: "utf8",
    },
  );
  assert.equal(child.status, 0, child.stdout + child.stderr);
  await assertUnchanged();
});

test("Google key removal needs no paid-project attestation but still requires explicit removal confirmation", async () => {
  const google = fields({
    provider: "gemini",
    model: "gemini-nano-banana-2.1",
    apiKey: geminiKey,
    paidGoogleAccount: "yes",
  });
  const saved = await page.action(args(google));
  assert.equal(saved.init?.status, 200);
  // A cancelled billing account must not prevent the operator revoking its key.
  const removal = fields({
    version: "1",
    provider: "gemini",
    model: "gemini-nano-banana-2.1",
    keyAction: "remove",
    apiKey: "",
  });
  const denied = await page.action(args(removal));
  assert.equal(denied.init?.status, 400);
  assert.match(denied.data.error || "", /Confirm that removing/);
  assertPrivateResponse(denied);
  assert.ok(
    (
      await db.aIProviderCredential.findUniqueOrThrow({
        where: { provider: "gemini" },
      })
    ).keyEncrypted,
  );
  const removed = await page.action(args({ ...removal, confirmRemove: "yes" }));
  assert.equal(removed.init?.status, 200);
  assert.equal(removed.data.saved, true);
  assertPrivateResponse(removed);
  const credential = await db.aIProviderCredential.findUniqueOrThrow({
    where: { provider: "gemini" },
  });
  assert.equal(credential.keyEncrypted, null);
  assert.equal(credential.disableEnvFallback, true);
  const loaded = await page.loader(args());
  assert.equal(loaded.data.settings.provider, "gemini");
  assert.equal(loaded.data.settings.configured, false);
  assert.equal(loaded.data.settings.version, 2);
  assertPrivateResponse(loaded);
  assert.equal(networkAttempts, 0);
});
