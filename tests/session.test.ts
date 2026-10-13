import assert from "node:assert/strict";
import { before, beforeEach, after, test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { Session } from "@shopify/shopify-api";

let temporary: string;
let db: (typeof import("../app/db.server"))["default"];
let encryption: typeof import("../app/services/session-storage.server");
const fixtureKey = "42".repeat(32);

before(async () => {
  const work = resolve("work");
  await mkdir(work, { recursive: true });
  temporary = await mkdtemp(join(work, "session-db-"));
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
  encryption = await import("../app/services/session-storage.server");
});
beforeEach(async () => {
  process.env.SESSION_ENCRYPTION_KEY = fixtureKey;
  await db.session.deleteMany();
});
after(async () => {
  await db?.$disconnect();
  if (temporary) {
    assert.ok(resolve(temporary).startsWith(resolve("work") + sep));
    await rm(temporary, { recursive: true, force: true });
  }
});
function fixture(id = "offline_one.myshopify.com", shop = "one.myshopify.com") {
  return new Session({
    id,
    shop,
    state: "fixture-state",
    isOnline: false,
    scope: "read_products",
    accessToken: "fixture-access-token-never-valid",
    refreshToken: "fixture-refresh-token-never-valid",
    expires: new Date(Date.now() + 60_000),
    refreshTokenExpires: new Date(Date.now() + 86_400_000),
  });
}

test("official adapter roundtrips encrypted tokens without mutating the caller or losing expiry", async () => {
  const adapter = new encryption.EncryptedPrismaSessionStorage(db);
  const original = fixture();
  const before = original.toObject();
  assert.equal(await adapter.storeSession(original), true);
  assert.deepEqual(original.toObject(), before);
  const row = await db.session.findUniqueOrThrow({
    where: { id: original.id },
  });
  assert.notEqual(row.accessToken, original.accessToken);
  assert.notEqual(row.refreshToken, original.refreshToken);
  assert.match(row.accessToken, /^enc:v1:/);
  const loaded = await adapter.loadSession(original.id);
  assert.ok(loaded);
  assert.equal(loaded.accessToken, original.accessToken);
  assert.equal(loaded.refreshToken, original.refreshToken);
  assert.equal(loaded.expires?.getTime(), original.expires?.getTime());
  assert.equal(
    loaded.refreshTokenExpires?.getTime(),
    original.refreshTokenExpires?.getTime(),
  );
  assert.equal(loaded.scope, original.scope);
  const previous = row.accessToken;
  await adapter.storeSession(original);
  assert.notEqual(
    (await db.session.findUniqueOrThrow({ where: { id: original.id } }))
      .accessToken,
    previous,
  );
  assert.equal(
    (await adapter.findSessionsByShop(original.shop))[0]?.accessToken,
    original.accessToken,
  );
});

test("wrong keys, altered ciphertext, changed shop/id and swapped token fields refuse credentials", async () => {
  const adapter = new encryption.EncryptedPrismaSessionStorage(db);
  const original = fixture();
  await adapter.storeSession(original);
  process.env.SESSION_ENCRYPTION_KEY = "99".repeat(32);
  const wrong = new encryption.EncryptedPrismaSessionStorage(db);
  assert.equal(await wrong.loadSession(original.id), undefined);
  assert.deepEqual(await wrong.findSessionsByShop(original.shop), []);
  process.env.SESSION_ENCRYPTION_KEY = fixtureKey;
  const row = await db.session.findUniqueOrThrow({
    where: { id: original.id },
  });
  const parts = row.accessToken.split(":");
  const tag = Buffer.from(parts[3], "base64url");
  tag[0] ^= 1;
  parts[3] = tag.toString("base64url");
  await db.session.update({
    where: { id: original.id },
    data: { accessToken: parts.join(":") },
  });
  assert.equal(await adapter.loadSession(original.id), undefined);
  await db.session.update({
    where: { id: original.id },
    data: { accessToken: row.accessToken, shop: "other.myshopify.com" },
  });
  assert.equal(await adapter.loadSession(original.id), undefined);
  await db.session.update({
    where: { id: original.id },
    data: { shop: original.shop, accessToken: row.refreshToken! },
  });
  assert.equal(await adapter.loadSession(original.id), undefined);
  const key = Buffer.from(fixtureKey, "hex");
  assert.throws(
    () =>
      encryption.openSessionToken(
        row.accessToken,
        { id: "different", shop: original.shop },
        "accessToken",
        key,
      ),
    encryption.SessionEncryptionError,
  );
});

test("plaintext legacy rows are not passed to the API and deletion uses the official adapter", async () => {
  const adapter = new encryption.EncryptedPrismaSessionStorage(db);
  await db.session.create({
    data: {
      id: "legacy",
      shop: "one.myshopify.com",
      state: "fixture",
      accessToken: "plaintext-fixture",
    },
  });
  assert.equal(await adapter.loadSession("legacy"), undefined);
  assert.deepEqual(await adapter.findSessionsByShop("one.myshopify.com"), []);
  assert.equal(await adapter.deleteSession("legacy"), true);
  assert.equal(await db.session.count(), 0);
  await adapter.storeSession(fixture("first"));
  await adapter.storeSession(fixture("second"));
  assert.equal(await adapter.deleteSessions(["first", "second"]), true);
  assert.equal(await db.session.count(), 0);
});

test("sessions without tokens and online identity fields retain official storage behavior", async () => {
  const adapter = new encryption.EncryptedPrismaSessionStorage(db);
  const pending = new Session({
    id: "pending",
    shop: "one.myshopify.com",
    state: "oauth-state",
    isOnline: false,
  });
  await adapter.storeSession(pending);
  const loaded = await adapter.loadSession(pending.id);
  assert.equal(loaded?.accessToken, undefined);
  assert.equal(loaded?.refreshToken, undefined);
  assert.equal(loaded?.state, pending.state);
  const online = new Session({
    ...fixture("online").toObject(),
    isOnline: true,
    onlineAccessInfo: {
      expires_in: 86_400,
      associated_user_scope: "read_products",
      associated_user: {
        id: 123,
        first_name: "Demo",
        last_name: "User",
        email: "fixture@example.test",
        email_verified: true,
        account_owner: true,
        locale: "en",
        collaborator: false,
      },
    },
  });
  await adapter.storeSession(online);
  const restored = await adapter.loadSession(online.id);
  assert.equal(restored?.onlineAccessInfo?.associated_user.id, 123);
  assert.equal(
    restored?.onlineAccessInfo?.associated_user.email,
    "fixture@example.test",
  );
  assert.equal(restored?.accessToken, online.accessToken);
});

test("a valid server key is required outside demo and production never uses the demo fallback", () => {
  const originalDemo = process.env.DEMO_MODE;
  const originalNode = process.env.NODE_ENV;
  try {
    delete process.env.SESSION_ENCRYPTION_KEY;
    process.env.DEMO_MODE = "false";
    assert.throws(
      () => encryption.sessionEncryptionKey(),
      /SESSION_ENCRYPTION_KEY is required/,
    );
    assert.throws(
      () => new encryption.EncryptedPrismaSessionStorage(db),
      /SESSION_ENCRYPTION_KEY is required/,
    );
    process.env.DEMO_MODE = "true";
    process.env.NODE_ENV = "test";
    assert.equal(encryption.sessionEncryptionKey().length, 32);
    process.env.NODE_ENV = "production";
    assert.throws(
      () => encryption.sessionEncryptionKey(),
      /SESSION_ENCRYPTION_KEY is required/,
    );
    process.env.SESSION_ENCRYPTION_KEY = "invalid-secret-value";
    assert.throws(
      () => encryption.sessionEncryptionKey(),
      (error: unknown) =>
        error instanceof Error &&
        !error.message.includes("invalid-secret-value"),
    );
  } finally {
    process.env.DEMO_MODE = originalDemo;
    process.env.NODE_ENV = originalNode;
    process.env.SESSION_ENCRYPTION_KEY = fixtureKey;
  }
});
