import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
// Resolve the server's own Morgan instance, even when dependencies are nested.
const serveRequire = createRequire(
  require.resolve("@react-router/serve/package.json"),
);
const morgan = serveRequire("morgan");
morgan.token("url", (request) => {
  try {
    // Shopify auth/proxy query parameters must reach handlers unchanged.
    // Only change Morgan's display token; never modify request.url/originalUrl.
    return new URL(
      request.originalUrl || request.url || "/",
      "http://request.invalid",
    ).pathname;
  } catch {
    return "/";
  }
});

// Keep upstream request handling, compression, static assets and signal hooks.
const entrypoint = serveRequire("./package.json").bin["react-router-serve"];
await import(pathToFileURL(serveRequire.resolve("./" + entrypoint)).href);
