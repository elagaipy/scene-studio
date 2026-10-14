import { spawn } from "node:child_process";
import { containerEnvironment } from "./container-config.mjs";

Object.assign(process.env, containerEnvironment(process.env));
const mode = process.argv[2] || "web";
const commands = {
  migrate: ["scripts/setup.mjs"],
  web: ["node_modules/@react-router/serve/bin.js", "./build/server/index.js"],
  worker: ["--import", "tsx", "scripts/worker.ts"],
};
if (!commands[mode])
  throw new Error("Use container command: migrate, web, or worker.");
await import("./check-production.mjs");
const child = spawn(process.execPath, commands[mode], {
  stdio: "inherit",
  env: process.env,
});
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}
child.on("error", () => {
  console.error("Container process could not start.");
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal === "SIGINT" ? 130 : 143);
});
