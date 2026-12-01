import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPrivateImage } from "../app/components/private-image";

const fixtureId = "12345678-1234-4234-9234-123456789abc";
const imageResponse = () =>
  new Response("fixture-image", { headers: { "Content-Type": "image/png" } });
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("private images use authenticated same-origin fetch and revoke only the local blob on cleanup", async () => {
  let calls = 0;
  let signal: AbortSignal | undefined;
  const revoked: string[] = [];
  let blobSize = 0;
  let ready!: (url: string) => void;
  const loaded = new Promise<string>((resolve) => {
    ready = resolve;
  });
  const dispose = loadPrivateImage(
    fixtureId,
    "output",
    ready,
    () => assert.fail("Successful media must load"),
    async (url, init) => {
      calls++;
      assert.equal(url, `/app/request-media/${fixtureId}?kind=output`);
      assert.equal(init?.cache, "no-store");
      assert.ok(init?.signal instanceof AbortSignal);
      signal = init.signal;
      // Authentication remains owned by App Bridge; no token appears in a URL.
      assert.equal(init.headers, undefined);
      return imageResponse();
    },
    {
      createObjectURL(blob) {
        assert.ok(blob instanceof Blob);
        blobSize = blob.size;
        return "blob:private-fixture";
      },
      revokeObjectURL(url) {
        revoked.push(url);
      },
    },
  );
  assert.equal(await loaded, "blob:private-fixture");
  assert.equal(calls, 1);
  assert.equal(blobSize, "fixture-image".length);
  assert.deepEqual(revoked, []);
  dispose();
  assert.equal(signal?.aborted, true);
  assert.deepEqual(revoked, ["blob:private-fixture"]);
});

for (const [name, response] of [
  ["unauthorized", () => new Response("Sign in", { status: 401 })],
  ["expired", () => new Response("Expired", { status: 410 })],
  [
    "authentication HTML",
    () =>
      new Response("<html>Login</html>", {
        headers: { "Content-Type": "text/html" },
      }),
  ],
] as const) {
  test(`${name} media never becomes an image blob or retries`, async () => {
    let calls = 0;
    let unavailable!: () => void;
    const failed = new Promise<void>((resolve) => {
      unavailable = resolve;
    });
    const dispose = loadPrivateImage(
      fixtureId,
      "output",
      () => assert.fail("Unauthenticated/expired media must not render"),
      unavailable,
      async () => {
        calls++;
        return response();
      },
      {
        createObjectURL: () => assert.fail("No blob URL should be created"),
        revokeObjectURL: () => assert.fail("No blob URL should exist"),
      },
    );
    await failed;
    dispose();
    assert.equal(calls, 1);
  });
}

test("switching requests aborts the old load and discards a late response", async () => {
  let reply!: (value: Response) => void;
  let signal: AbortSignal | undefined;
  const dispose = loadPrivateImage(
    fixtureId,
    "source",
    () => assert.fail("An unmounted request must not display a stale image"),
    () => assert.fail("An aborted request must not update the UI"),
    async (_url, init) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        reply = resolve;
      });
    },
    {
      createObjectURL: () =>
        assert.fail("A late response must not retain an image"),
      revokeObjectURL: () => assert.fail("No blob URL was created"),
    },
  );
  dispose();
  assert.equal(signal?.aborted, true);
  reply(imageResponse());
  await tick();
});

test("cleanup while reading image bytes does not create or retain an object URL", async () => {
  let finishBlob!: (value: Blob) => void;
  const response = imageResponse();
  response.blob = () =>
    new Promise<Blob>((resolve) => {
      finishBlob = resolve;
    });
  const dispose = loadPrivateImage(
    fixtureId,
    "output",
    () =>
      assert.fail("Late image bytes must not update an unmounted component"),
    () => assert.fail("Disposal must not display an error"),
    async () => response,
    {
      createObjectURL: () => assert.fail("Aborted bytes must not be retained"),
      revokeObjectURL: () => assert.fail("No blob URL was created"),
    },
  );
  await tick();
  dispose();
  finishBlob(new Blob(["fixture-image"], { type: "image/png" }));
  await tick();
});
