import assert from "node:assert/strict";
import { test } from "node:test";
import {
  publicPageInfo,
  publicPageResponse,
} from "../app/services/public-info.server";

const request = new Request("https://app.scenestudio.app/privacy");
const configured = {
  PUBLIC_PUBLISHER_NAME: "Example Publisher",
  PUBLIC_SUPPORT_EMAIL: "support+privacy@scenestudio.app",
  NODE_ENV: "production",
};

test("public pages remain unavailable until both valid identity fields exist", () => {
  for (const environment of [
    {},
    { PUBLIC_PUBLISHER_NAME: "Example Publisher" },
    { PUBLIC_SUPPORT_EMAIL: "support@scenestudio.app" },
    { ...configured, PUBLIC_PUBLISHER_NAME: "  " },
    { ...configured, PUBLIC_PUBLISHER_NAME: "a".repeat(201) },
    { ...configured, PUBLIC_PUBLISHER_NAME: "Publisher\nInjected" },
  ]) {
    const response = publicPageResponse(request, environment);
    assert.equal(response.init?.status, 503);
    assert.deepEqual(response.data, {
      available: false,
      draft: false,
      publisherName: null,
      supportEmail: null,
      supportHref: null,
    });
    const headers = new Headers(response.init?.headers);
    assert.equal(headers.get("Cache-Control"), "no-store");
    assert.equal(headers.get("X-Robots-Tag"), "noindex, nofollow");
  }
});

test("email configuration cannot inject mail headers, URLs or multiple recipients", () => {
  for (const email of [
    "mailto:support@scenestudio.app",
    "support@scenestudio.app?bcc=someone@scenestudio.app",
    "support@scenestudio.app\r\nBcc: someone@scenestudio.app",
    "support@scenestudio.app,other@scenestudio.app",
    "<support@scenestudio.app>",
    "first..last@scenestudio.app",
    ".support@scenestudio.app",
    "support@localhost",
    "support@example.com",
    "support@app.test",
  ]) {
    const info = publicPageInfo(request, {
      ...configured,
      PUBLIC_SUPPORT_EMAIL: email,
    });
    assert.equal(info.available, false, email);
    assert.equal(info.supportHref, null, email);
  }
});

test("configured pages expose only public identity and a safe mailto recipient", () => {
  const response = publicPageResponse(request, {
    ...configured,
    PUBLIC_PUBLISHER_NAME: "  Example & Partners  ",
    PUBLIC_SUPPORT_EMAIL: "  support+privacy@scenestudio.app  ",
    OPENAI_API_KEY: "test-private-value-not-to-return",
  });
  assert.equal(response.init?.status, 200);
  assert.equal(response.data.publisherName, "Example & Partners");
  assert.equal(response.data.supportEmail, "support+privacy@scenestudio.app");
  assert.equal(
    response.data.supportHref,
    "mailto:support%2Bprivacy%40scenestudio.app",
  );
  assert.equal(response.data.draft, false);
  assert.equal(new Headers(response.init?.headers).has("X-Robots-Tag"), false);
  assert.equal(
    JSON.stringify(response.data).includes("test-private-value"),
    false,
  );
});

test("unconfigured draft preview is restricted to non-production loopback demo", () => {
  for (const hostname of ["localhost", "127.0.0.1"]) {
    const local = new Request(`http://${hostname}:3000/privacy`);
    const response = publicPageResponse(local, {}, true);
    assert.equal(response.init?.status, 200);
    assert.equal(response.data.draft, true);
    assert.equal(response.data.publisherName, null);
    assert.equal(
      new Headers(response.init?.headers).get("X-Robots-Tag"),
      "noindex, nofollow",
    );
    assert.equal(publicPageResponse(local, {}, false).init?.status, 503);
    assert.equal(
      publicPageResponse(local, { NODE_ENV: "production" }, true).init?.status,
      503,
    );
  }
  for (const hostname of [
    "app.scenestudio.app",
    "localhost.scenestudio.app",
    "127.0.0.1.scenestudio.app",
  ]) {
    assert.equal(
      publicPageResponse(new Request(`https://${hostname}/privacy`), {}, true)
        .init?.status,
      503,
    );
  }
});
