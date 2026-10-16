import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

async function waitFor(
  check: () => boolean,
  timeout = 5000,
  phase = "request logs",
) {
  const deadline = Date.now() + timeout;
  while (!check()) {
    if (Date.now() > deadline)
      throw new Error(
        `Fixture server timed out waiting for ${phase} after ${timeout} ms.`,
      );
    await new Promise((done) => setTimeout(done, 10));
  }
}

test(
  "real serve CLI omits auth queries from logs while preserving routing, assets and graceful close",
  { timeout: 90000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "scene-request-log-test-"));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    let stopChild = async () => {};
    t.after(async () => {
      await stopChild();
      await rm(directory, { recursive: true, force: true });
    });
    await mkdir(join(directory, "client", "assets"), { recursive: true });
    await writeFile(
      join(directory, "client", "assets", "fixture.js"),
      "fixture asset\n",
    );
    const build = join(directory, "server.mjs");
    await writeFile(
      build,
      `
    import { fileURLToPath } from "node:url";
    export const publicPath = "/";
    export const assetsBuildDirectory = fileURLToPath(new URL("./client", import.meta.url));
    export function fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/slow") {
        const encoder = new TextEncoder();
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode("started\\n"));
            setTimeout(() => {
              controller.enqueue(encoder.encode("finished\\n"));
              controller.close();
            }, 150);
          },
        }), { headers: { "Content-Type": "text/plain", "Cache-Control": "no-transform" } });
      }
      return Response.json({ path: url.pathname, search: url.search, params: [...url.searchParams] }, {
        status: url.pathname === "/missing" ? 404 : 200,
      });
    }
  `,
    );
    // Windows does not deliver Unix SIGTERM to Node. Exercise the same upstream
    // signal hook through IPC, and disconnect IPC so it cannot keep the child alive.
    const signals = join(directory, "fixture-signals.mjs");
    await writeFile(
      signals,
      `
    process.on("message", (message) => {
      if (message === "fixture-sigterm") {
        process.disconnect();
        process.emit("SIGTERM");
      }
    });
  `,
    );
    const portProbe = createServer();
    portProbe.listen(0, "127.0.0.1");
    await once(portProbe, "listening");
    const address = portProbe.address();
    assert(address && typeof address !== "string");
    const port = address.port;
    await new Promise<void>((done, reject) =>
      portProbe.close((error) => (error ? reject(error) : done())),
    );
    const wrapper = fileURLToPath(
      new URL("../scripts/serve.mjs", import.meta.url),
    );
    const startedAt = Date.now();
    const child = spawn(
      process.execPath,
      ["--import", pathToFileURL(signals).href, wrapper, build],
      {
        cwd: directory,
        env: {
          ...process.env,
          NODE_ENV: "production",
          HOST: "127.0.0.1",
          PORT: String(port),
        },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        windowsHide: true,
      },
    );
    let output = "";
    child.stdout!.on("data", (chunk) => {
      output += String(chunk);
    });
    child.stderr!.on("data", (chunk) => {
      output += String(chunk);
    });
    const exited = once(child, "exit");
    stopChild = async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exited;
    };
    // This launches the real framework CLI from a cold child process. Antivirus
    // and cold module reads can exceed five seconds on Windows even though the
    // HTTP assertions are fast. Keep a separate bounded startup deadline; the
    // post-request log deadline and all secret-redaction assertions stay strict.
    await waitFor(
      () => {
        if (child.exitCode !== null || child.signalCode !== null)
          throw new Error(
            `Fixture server exited before listening (code ${child.exitCode}, signal ${child.signalCode}).`,
          );
        return output.includes("[react-router-serve]");
      },
      60000,
      "CLI startup",
    );
    t.diagnostic(`Real serve CLI startup: ${Date.now() - startedAt} ms`);
    const base = "http://127.0.0.1:" + port;
    const query =
      "id_token=fixture-jwt-a.b.c&hmac=fixture-hmac&session=fixture-session&shop=fixture.myshopify.com&host=fixture-host&locale=en&return_to=%2Fapp%3Ftab%3Dbilling&unknown=fixture-private-value";
    const response = await fetch(base + "/app?" + query);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.path, "/app");
    assert.equal(payload.search, "?" + query);
    assert.deepEqual(payload.params, [...new URLSearchParams(query)]);
    const missing = await fetch(
      base + "/missing?session=fixture-missing-token",
    );
    assert.equal(missing.status, 404);
    await missing.arrayBuffer();
    const asset = await fetch(
      base + "/assets/fixture.js?session=fixture-asset-token",
    );
    assert.equal(await asset.text(), "fixture asset\n");
    assert.match(asset.headers.get("cache-control") || "", /max-age=31536000/);
    assert.match(asset.headers.get("cache-control") || "", /immutable/);
    assert.equal(asset.headers.get("x-powered-by"), null);
    await waitFor(
      () =>
        output.includes("GET /app 200") && output.includes("GET /missing 404"),
    );
    assert.doesNotMatch(
      output,
      /fixture-jwt|fixture-hmac|fixture-session|fixture-host|fixture\.myshopify|fixture-private|fixture-missing|fixture-asset|id_token=|hmac=|session=|return_to=|unknown=/,
    );
    const slow = await fetch(base + "/slow?session=fixture-slow-token");
    assert(slow.body);
    const reader = slow.body.getReader();
    const first = await reader.read();
    assert.equal(new TextDecoder().decode(first.value), "started\n");
    child.send("fixture-sigterm");
    let remaining = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      remaining += new TextDecoder().decode(chunk.value);
    }
    assert.equal(remaining, "finished\n");
    const [code, signal] = await exited;
    assert.equal(code, 0);
    assert.equal(signal, null);
    assert.match(output, /GET \/slow 200/);
    assert.doesNotMatch(output, /fixture-slow-token|session=/);
  },
);
