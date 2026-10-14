import { existsSync } from "node:fs";
import { touchHeartbeat, clearHeartbeat } from "./worker-health.mjs";
if (existsSync(".env")) process.loadEnvFile(".env");
// Check the background process before opening its database or accepting work.
// The local demo continues to use its separate SQLite preview database.
if (process.env.NODE_ENV === "production") {
  await import("./check-production.mjs");
}
const { workerTick, cleanupExpired } =
  await import("../app/services/worker.server");
const { isDemo, requiredEnv } = await import("../app/services/config.server");
const { default: prisma } = await import("../app/db.server");
if (!isDemo) {
  requiredEnv("OPENAI_API_KEY");
  requiredEnv("OPENAI_IMAGE_MODEL");
}
let stopping = false,
  lastCleanup = 0;
const heartbeatPath = process.env.WORKER_HEARTBEAT_PATH;
await clearHeartbeat(heartbeatPath);
await prisma.generationJob.findFirst({ select: { id: true } });
await touchHeartbeat(heartbeatPath);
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
    await touchHeartbeat(heartbeatPath);
  } catch (error) {
    console.error(
      "Worker task failed:",
      error instanceof Error ? error.name : "UnknownError",
    );
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
await clearHeartbeat(heartbeatPath);
await prisma.$disconnect();
