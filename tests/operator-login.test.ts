import assert from "node:assert/strict";
import { createHmac, scryptSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { createCookie, type ActionFunctionArgs } from "react-router";

const origin = "https://operator.example.test";
const password = "operator-fixture-password-only";
const sessionSecret = "operator-fixture-session-secret-only";
let temporary: string;
let db: (typeof import("../app/db.server"))["default"];
let security: typeof import("../app/services/security.server");
let login: (typeof import("../app/routes/operator_.login"))["action"];
let logout: (typeof import("../app/routes/operator_.logout"))["action"];

before(async () => {
  temporary = await mkdtemp(join(tmpdir(), "scene-operator-login-"));
  const database = join(temporary, "test.sqlite");
  await writeFile(database, "");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  process.env.NODE_ENV = "production";
  process.env.DEMO_MODE = "false";
  process.env.SHOPIFY_APP_URL = origin;
  process.env.OPERATOR_SESSION_SECRET = sessionSecret;
  const salt = "fixture-salt";
  process.env.OPERATOR_PASSWORD_HASH = `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
  const migration = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(migration.status, 0, migration.stdout + migration.stderr);
  db = (await import("../app/db.server")).default;
  security = await import("../app/services/security.server");
  login = (await import("../app/routes/operator_.login")).action;
  logout = (await import("../app/routes/operator_.logout")).action;
});

beforeEach(async () => {
  await db.rateLimitBucket.deleteMany();
});

after(async () => {
  await db?.$disconnect();
  if (temporary) {
    assert.equal(dirname(resolve(temporary)), resolve(tmpdir()));
    assert.ok(basename(temporary).startsWith("scene-operator-login-"));
    await rm(temporary, { recursive: true, force: true });
  }
});

// Model browser path matching and same-name cookie replacement independently of
// the app, so tests exercise transport instead of handing every cookie to loaders.
class BrowserCookies {
  private values = new Map<string, { pair: string; path: string }>();

  receive(headers: Headers) {
    for (const value of headers.getSetCookie()) {
      const [pair, ...attributes] = value.split("; ");
      const path =
        attributes.find((part) => part.startsWith("Path="))?.slice(5) || "/";
      const name = pair.slice(0, pair.indexOf("="));
      const key = `${name}:${path}`;
      if (attributes.includes("Max-Age=0")) this.values.delete(key);
      else this.values.set(key, { pair, path });
    }
  }

  forPath(path: string) {
    return [...this.values.values()]
      .filter(
        (cookie) =>
          path === cookie.path ||
          (path.startsWith(cookie.path) &&
            (cookie.path.endsWith("/") || path[cookie.path.length] === "/")),
      )
      .sort((left, right) => right.path.length - left.path.length)
      .map((cookie) => cookie.pair)
      .join("; ");
  }
}

function argumentsFor(request: Request): ActionFunctionArgs {
  const url = new URL(request.url);
  return {
    request,
    url,
    pattern: url.pathname.replace(/\.data$/, ""),
    params: {},
    context: {},
  };
}

function loginRequest(value = password, requestOrigin = origin) {
  return new Request(`${origin}/operator/login.data`, {
    method: "POST",
    headers: { Origin: requestOrigin },
    body: new URLSearchParams({ password: value }),
  });
}

function protectedRequest(path: string, cookies: BrowserCookies) {
  return new Request(`${origin}${path}`, {
    headers: { Cookie: cookies.forPath(path) },
  });
}

function sessionHeaders(cookie: string) {
  return new Headers({ "Set-Cookie": cookie });
}

const rejectedSession = (error: unknown) =>
  error instanceof Response &&
  error.status === 302 &&
  error.headers.get("Location") === "/operator/login";

test("login migrates the legacy cookie and authenticates single-fetch and descendant requests", async () => {
  const cookies = new BrowserCookies();
  const oldCookie = (await security.createOperatorSession()).replace(
    "Path=/;",
    "Path=/operator;",
  );
  cookies.receive(sessionHeaders(oldCookie));
  assert.ok(cookies.forPath("/operator/shops/fixture.data"));
  assert.equal(cookies.forPath("/operator.data"), "");
  await assert.rejects(
    security.requireOperator(protectedRequest("/operator.data", cookies)),
    rejectedSession,
  );

  const response = await login(argumentsFor(loginRequest()));
  assert.ok(response instanceof Response);
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("Location"), "/operator");
  const setCookies = response.headers.getSetCookie();
  assert.equal(
    setCookies.length,
    2,
    "Cookie deletion and creation must be separate headers",
  );
  assert.ok(
    setCookies.some(
      (cookie) =>
        cookie.includes("Path=/operator;") && cookie.includes("Max-Age=0"),
    ),
  );
  const current = setCookies.find((cookie) => cookie.includes("Path=/;"))!;
  assert.match(current, /Max-Age=28800/);
  for (const cookie of setCookies) {
    assert.match(cookie, /; HttpOnly/);
    assert.match(cookie, /; Secure/);
    assert.match(cookie, /; SameSite=Strict/);
    assert.doesNotMatch(cookie, /Domain=/);
  }
  cookies.receive(response.headers);
  for (const path of [
    "/operator",
    "/operator.data",
    "/operator/shops/fixture.data",
    "/operator/tickets/fixture",
  ]) {
    assert.equal(
      cookies.forPath(path).split("; ").length,
      1,
      "Legacy cookie must not shadow the new session",
    );
    assert.deepEqual(
      await security.requireOperator(protectedRequest(path, cookies)),
      { actor: "owner", demo: false },
    );
  }
});

test("logout expires both root and legacy cookies and protects subsequent data requests", async () => {
  const cookies = new BrowserCookies();
  const current = await security.createOperatorSession();
  cookies.receive(sessionHeaders(current));
  cookies.receive(
    sessionHeaders(current.replace("Path=/;", "Path=/operator;")),
  );
  assert.equal(cookies.forPath("/operator/logout.data").split("; ").length, 2);
  const response = await logout(
    argumentsFor(
      new Request(`${origin}/operator/logout.data`, {
        method: "POST",
        headers: {
          Origin: origin,
          Cookie: cookies.forPath("/operator/logout.data"),
        },
      }),
    ),
  );
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("Location"), "/operator/login");
  const setCookies = response.headers.getSetCookie();
  assert.equal(setCookies.length, 2);
  assert.ok(setCookies.every((cookie) => cookie.includes("Max-Age=0")));
  assert.ok(setCookies.some((cookie) => cookie.includes("Path=/;")));
  assert.ok(setCookies.some((cookie) => cookie.includes("Path=/operator;")));
  cookies.receive(response.headers);
  for (const path of [
    "/operator",
    "/operator.data",
    "/operator/shops/fixture.data",
  ]) {
    assert.equal(cookies.forPath(path), "");
    await assert.rejects(
      security.requireOperator(protectedRequest(path, cookies)),
      rejectedSession,
    );
  }
});

test("invalid passwords and cross-origin actions cannot issue or clear operator sessions", async () => {
  const invalid = await login(
    argumentsFor(loginRequest("wrong-fixture-password")),
  );
  assert.ok(!(invalid instanceof Response));
  assert.equal(invalid.init?.status, 401);
  assert.equal(new Headers(invalid.init?.headers).getSetCookie().length, 0);
  await assert.rejects(
    login(argumentsFor(loginRequest(password, "https://other.example.test"))),
    (error: unknown) => error instanceof Response && error.status === 403,
  );
  const cookie = (await security.createOperatorSession()).split(";")[0];
  await assert.rejects(
    logout(
      argumentsFor(
        new Request(`${origin}/operator/logout.data`, {
          method: "POST",
          headers: { Origin: "https://other.example.test", Cookie: cookie },
        }),
      ),
    ),
    (error: unknown) => error instanceof Response && error.status === 403,
  );
});

test("missing, tampered, expired and outdated-credential cookies cannot access operator data", async () => {
  const cookie = createCookie("__scene_operator", { path: "/" });
  const signed = async (claims: object) => {
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const mac = createHmac("sha256", sessionSecret)
      .update(payload)
      .digest("base64url");
    return cookie.serialize(`${payload}.${mac}`);
  };
  const version = security
    .sha256(process.env.OPERATOR_PASSWORD_HASH!)
    .slice(0, 16);
  const cases = [
    null,
    await cookie.serialize("tampered.invalid"),
    await signed({ exp: Date.now() - 1000, nonce: "fixture", version }),
    await signed({
      exp: Date.now() + 60000,
      nonce: "fixture",
      version: "old-password-version",
    }),
    await signed({ nonce: "fixture", version }),
  ];
  for (const invalid of cases) {
    const cookies = new BrowserCookies();
    if (invalid) cookies.receive(sessionHeaders(invalid));
    await assert.rejects(
      security.requireOperator(protectedRequest("/operator.data", cookies)),
      rejectedSession,
    );
  }
});
