import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";

// Inert fixtures must fail before opening a DB or making a paid request.
const production = {
  ...process.env,
  NODE_ENV: "production", DEMO_MODE: "false", DATABASE_URL: "file:./test.sqlite",
  SHOPIFY_API_KEY: "fixture", SHOPIFY_API_SECRET: "fixture", SHOPIFY_APP_URL: "https://app.example.test",
  SHOPIFY_APP_HANDLE: "fixture", SHOPIFY_PARTNER_ORG_ID: "1", SHOPIFY_PARTNER_APP_ID: "gid://shopify/App/1",
  SHOPIFY_PARTNER_ACCESS_TOKEN: "fixture", OPENAI_API_KEY: "fixture", OPENAI_IMAGE_MODEL: "fixture",
  SESSION_ENCRYPTION_KEY: "42".repeat(32), OPERATOR_PASSWORD_HASH: "fixture:fixture",
  OPERATOR_SESSION_SECRET: "fixture-session-secret-at-least-thirty-two-characters",
  STOREFRONT_SESSION_SECRET: "fixture-storefront-secret-at-least-thirty-two-characters",
  PRIVATE_STORAGE_PATH: "./storage/private", SHOPIFY_NO_CHARGE_TESTING: "false",
  PUBLIC_PUBLISHER_NAME: "Fixture publisher", PUBLIC_SUPPORT_EMAIL: "support@scene-studio-fixture.dev",
};
test("local preview selects an isolated fixture database and private storage", async () => {
  const { demoEnvironment } = await import("../scripts/demo-env");
  const env = demoEnvironment();
  assert.equal(env.DEMO_MODE, "true"); assert.equal(env.NODE_ENV, "development");
  assert.equal(env.DATABASE_URL, "file:./demo.sqlite"); assert.equal(env.PRIVATE_STORAGE_PATH, "./storage/demo-private");
  assert.equal(env.SHOPIFY_API_KEY, "local-preview"); assert.equal(env.SHOPIFY_APP_URL, "http://localhost:3000");
});
test("production worker refuses a SQLite database before accepting work", () => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/worker.ts"], { env: production, encoding: "utf8", timeout: 15_000 });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Production requires a separate PostgreSQL database/);
  assert.doesNotMatch(result.stdout, /worker ready/);
});
test("production worker refuses demo mode before accepting work", () => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/worker.ts"], { env: { ...production, DEMO_MODE: "true" }, encoding: "utf8", timeout: 15_000 });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DEMO_MODE cannot be used in production/);
  assert.doesNotMatch(result.stdout, /worker ready/);
});
