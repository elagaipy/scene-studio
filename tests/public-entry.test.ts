import assert from "node:assert/strict";
import { test } from "node:test";
import { publicEntryResponse } from "../app/services/public-entry.server";

test("public visitors stay on Shopify-owned install/open instructions", () => {
  for (const path of ["/", "/auth/login"]) {
    assert.equal(
      publicEntryResponse(new Request(`https://app.example${path}`), false),
      null,
    );
    assert.equal(
      publicEntryResponse(
        new Request(
          `https://app.example${path}?returnTo=https://attacker.example`,
        ),
        false,
      ),
      null,
    );
  }
});

test("Shopify entry preserves signed query bytes for authenticated /app", () => {
  const query =
    "?shop=test-shop.myshopify.com&host=YWRtaW4uc2hvcGlmeS5jb20vc3RvcmUvdGVzdA%3D%3D" +
    "&embedded=1&id_token=not-a-real-token&timestamp=1791979200&hmac=not-a-real-hmac" +
    "&returnTo=https%3A%2F%2Fattacker.example&extra=with%20space&extra=second";
  for (const path of ["/", "/auth/login"]) {
    const response = publicEntryResponse(
      new Request(`https://app.example${path}${query}`),
      false,
    );
    assert.equal(response?.status, 302);
    assert.equal(response?.headers.get("Location"), `/app${query}`);
    assert.equal(response?.headers.get("Cache-Control"), "no-store");
  }
});

test("entry forwards authentication context without treating it as identity", () => {
  for (const query of [
    "?shop=attacker.example",
    "?host=invalid",
    "?id_token=invalid",
  ]) {
    const response = publicEntryResponse(
      new Request(`https://app.example/auth/login${query}`),
      false,
    );
    assert.equal(response?.headers.get("Location"), `/app${query}`);
    assert.equal(response?.headers.has("Set-Cookie"), false);
  }
  const request = new Request("https://app.example/auth/login", {
    headers: { Authorization: "Bearer not-a-real-token" },
  });
  assert.equal(
    publicEntryResponse(request, false)?.headers.get("Location"),
    "/app",
  );
});

test("manual login submissions are rejected without redirects or cookies", async () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const response = publicEntryResponse(
      new Request(
        "https://app.example/auth/login?shop=test-shop.myshopify.com",
        {
          method,
          body: new URLSearchParams({ shop: "test-shop.myshopify.com" }),
        },
      ),
      true,
    );
    assert.equal(response?.status, 405);
    assert.equal(response?.headers.get("Allow"), "GET, HEAD");
    assert.equal(response?.headers.has("Location"), false);
    assert.equal(response?.headers.has("Set-Cookie"), false);
    assert.match(
      await response!.text(),
      /Shopify admin or its App Store listing/,
    );
  }
});

test("local demo convenience never authenticates an external hostname", () => {
  for (const hostname of ["localhost", "127.0.0.1"]) {
    assert.equal(
      publicEntryResponse(
        new Request(`http://${hostname}:3000/`),
        true,
      )?.headers.get("Location"),
      "/app",
    );
    assert.equal(
      publicEntryResponse(new Request(`http://${hostname}:3000/`), false),
      null,
    );
  }
  assert.equal(
    publicEntryResponse(new Request("https://app.example/"), true),
    null,
  );
  const head = publicEntryResponse(
    new Request("http://localhost:3000/", { method: "HEAD" }),
    true,
  );
  assert.equal(head?.headers.get("Location"), "/app");
});
