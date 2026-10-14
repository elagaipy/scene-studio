import { stat, writeFile, rm } from "node:fs/promises";

export async function touchHeartbeat(path) {
  if (path) await writeFile(path, "ready\n", { mode: 0o600 });
}
export async function clearHeartbeat(path) {
  if (path) await rm(path, { force: true });
}
export async function heartbeatIsFresh(path, now = Date.now()) {
  if (!path) return false;
  try {
    const { mtimeMs } = await stat(path);
    // One bounded pass can include entitlement checks, image generation and billing.
    return mtimeMs <= now + 5_000 && now - mtimeMs < 15 * 60_000;
  } catch {
    return false;
  }
}
