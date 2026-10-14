import { heartbeatIsFresh } from "./worker-health.mjs";

try {
  const mode = process.argv[2] || "web";
  if (mode === "worker") {
    if (!(await heartbeatIsFresh(process.env.WORKER_HEARTBEAT_PATH)))
      process.exitCode = 1;
  } else if (mode === "web") {
    const port = process.env.PORT || "3000";
    if (!/^\d{1,5}$/.test(port)) throw new Error("Invalid port");
    const response = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok || (await response.text()) !== "ok") process.exitCode = 1;
  } else {
    process.exitCode = 1;
  }
} catch {
  process.exitCode = 1;
}
