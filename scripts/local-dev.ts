import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { demoEnvironment } from "./demo-env";
const env = { ...demoEnvironment(), HOST: "127.0.0.1", PORT: "3000" };
// No OpenAI key is read in demo mode. Fixtures are clearly labelled throughout the UI.
const built = process.argv.includes("--built");
const webArgs = built
  ? [
      fileURLToPath(
        new URL("../node_modules/@react-router/serve/bin.js", import.meta.url),
      ),
      "./build/server/index.js",
    ]
  : [
      fileURLToPath(
        new URL("../node_modules/vite/bin/vite.js", import.meta.url),
      ),
      "--host",
      "127.0.0.1",
    ];
const web = spawn(process.execPath, webArgs, {
  env,
  stdio: "inherit",
});
const worker = spawn(
  process.execPath,
  ["--import", "tsx", "scripts/worker.ts"],
  { env, stdio: "inherit" },
);
function stop() {
  web.kill();
  worker.kill();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
web.on("exit", (code) => {
  worker.kill();
  process.exit(code || 0);
});
