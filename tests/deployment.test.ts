import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { containerEnvironment } from "../scripts/container-config.mjs";
import {
  clearHeartbeat,
  heartbeatIsFresh,
  touchHeartbeat,
} from "../scripts/worker-health.mjs";

test("container PostgreSQL credentials are encoded without changing the configured password", () => {
  const password = "space @:/?#%+";
  const env = containerEnvironment({
    DATABASE_HOST: "database",
    POSTGRES_PASSWORD: password,
    DATABASE_URL: "file:./dev.sqlite",
  });
  const url = new URL(env.DATABASE_URL!);
  assert.equal(decodeURIComponent(url.password), password);
  assert.equal(url.hostname, "database");
  assert.equal(url.pathname, "/scene_studio");
  assert.equal(env.POSTGRES_PASSWORD, password);
  assert.equal(
    containerEnvironment({ DATABASE_URL: "postgresql://external/db" })
      .DATABASE_URL,
    "postgresql://external/db",
  );
  assert.throws(
    () => containerEnvironment({ DATABASE_HOST: "database" }),
    /POSTGRES_PASSWORD/,
  );
  assert.throws(
    () =>
      containerEnvironment({
        DATABASE_HOST: "bad/host",
        POSTGRES_PASSWORD: password,
      }),
    /hostname/,
  );
});

test("worker health rejects missing, stale and future heartbeats and clears on shutdown", async () => {
  const dir = await mkdtemp(join(tmpdir(), "scene-heartbeat-test-"));
  const path = join(dir, "worker");
  try {
    assert.equal(await heartbeatIsFresh(path), false);
    await touchHeartbeat(path);
    assert.equal(await heartbeatIsFresh(path), true);
    const old = new Date(Date.now() - 16 * 60_000);
    await utimes(path, old, old);
    assert.equal(await heartbeatIsFresh(path), false);
    const future = new Date(Date.now() + 60_000);
    await utimes(path, future, future);
    assert.equal(await heartbeatIsFresh(path), false);
    await touchHeartbeat(path);
    await clearHeartbeat(path);
    assert.equal(await heartbeatIsFresh(path), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("production preflight rejects unusable operator hashes and public or relative private storage", async () => {
  const dir = await mkdtemp(join(tmpdir(), "scene-preflight-test-"));
  const script = fileURLToPath(
    new URL("../scripts/check-production.mjs", import.meta.url),
  );
  const env = {
    ...process.env,
    NODE_ENV: "production",
    DEMO_MODE: "false",
    DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1/fixture",
    SHOPIFY_API_KEY: "fixture",
    SHOPIFY_API_SECRET: "fixture",
    SHOPIFY_APP_URL: "https://app.example.test",
    SHOPIFY_APP_HANDLE: "fixture",
    SHOPIFY_PARTNER_ORG_ID: "1",
    SHOPIFY_PARTNER_APP_ID: "gid://shopify/App/1",
    SHOPIFY_PARTNER_ACCESS_TOKEN: "fixture",
    OPENAI_API_KEY: "fixture",
    OPENAI_IMAGE_MODEL: "fixture",
    SESSION_ENCRYPTION_KEY: "42".repeat(32),
    OPERATOR_PASSWORD_HASH: `${"ab".repeat(24)}:${"cd".repeat(64)}`,
    OPERATOR_SESSION_SECRET:
      "fixture-session-secret-at-least-thirty-two-characters",
    STOREFRONT_SESSION_SECRET:
      "fixture-storefront-secret-at-least-thirty-two-characters",
    PRIVATE_STORAGE_PATH: join(dir, "private"),
    SHOPIFY_NO_CHARGE_TESTING: "false",
    PUBLIC_PUBLISHER_NAME: "Fixture publisher",
    PUBLIC_SUPPORT_EMAIL: "support@scene-studio-fixture.dev",
  };
  const run = (overrides = {}) =>
    spawnSync(process.execPath, [script], {
      cwd: dir,
      env: { ...env, ...overrides },
      encoding: "utf8",
      timeout: 15_000,
    });
  try {
    assert.equal(run().status, 0);
    assert.equal(
      run({ OPENAI_API_KEY: "", OPENAI_IMAGE_MODEL: "" }).status,
      0,
      "Admin setup remains available before an AI key is configured",
    );
    assert.equal(run({ APP_DOMAIN: "" }).status, 0);
    assert.match(
      run({ PUBLIC_PUBLISHER_NAME: "" }).stderr,
      /Missing production settings: PUBLIC_PUBLISHER_NAME/,
    );
    assert.match(
      run({ PUBLIC_SUPPORT_EMAIL: "support@example.com" }).stderr,
      /valid PUBLIC_PUBLISHER_NAME and PUBLIC_SUPPORT_EMAIL/,
    );
    assert.match(
      run({ PUBLIC_PUBLISHER_NAME: "   " }).stderr,
      /valid PUBLIC_PUBLISHER_NAME and PUBLIC_SUPPORT_EMAIL/,
    );
    assert.equal(run({ APP_DOMAIN: "app.example.test" }).status, 0);
    assert.match(
      run({ APP_DOMAIN: "app.example.test { respond injected }" }).stderr,
      /DNS hostname/,
    );
    assert.match(
      run({ APP_DOMAIN: "https://app.example.test" }).stderr,
      /DNS hostname/,
    );
    assert.match(run({ APP_DOMAIN: "127.0.0.1" }).stderr, /DNS hostname/);
    assert.match(
      run({ APP_DOMAIN: "different.example.test" }).stderr,
      /must match/,
    );
    assert.match(
      run({ OPERATOR_PASSWORD_HASH: "not-a-hash" }).stderr,
      /npm run hash-password/,
    );
    assert.match(
      run({ PRIVATE_STORAGE_PATH: "./private" }).stderr,
      /absolute path/,
    );
    assert.match(
      run({ PRIVATE_STORAGE_PATH: join(dir, "public", "private") }).stderr,
      /public asset directory/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
