import { existsSync } from "node:fs";
if (existsSync(".env")) process.loadEnvFile(".env");
// Check the background process before opening its database or accepting work.
// The local demo continues to use its separate SQLite preview database.
if (process.env.NODE_ENV === "production") {
  await import("./check-production.mjs");
}
const { workerTick, cleanupExpired } =
  await import("../app/services/worker.server");
const { isDemo, requiredEnv } = await import("../app/services/config.server");
if (!isDemo) {
  requiredEnv("OPENAI_API_KEY");
  requiredEnv("OPENAI_IMAGE_MODEL");
}
let stopping = false,
  lastCleanup = 0;
process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});
console.log(
  isDemo
    ? "Demo worker ready; no AI or billing requests."
    : "Generation and billing worker ready.",
);
while (!stopping) {
  try {
    if (Date.now() - lastCleanup > 10000) {
      await cleanupExpired();
      lastCleanup = Date.now();
    }
    await workerTick();
  } catch (error) {
    console.error(
      "Worker task failed:",
      error instanceof Error ? error.name : "UnknownError",
    );
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
