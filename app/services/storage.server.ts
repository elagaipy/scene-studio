import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
const storageRoot = () =>
  resolve(process.env.PRIVATE_STORAGE_PATH || "./storage/private");
export function storagePath(key: string) {
  if (!/^[a-f0-9-]{36}\.(png|svg)$/.test(key))
    throw new Error("Invalid storage key");
  return join(storageRoot(), key);
}
export async function savePrivate(
  bytes: Buffer,
  extension: "png" | "svg" = "png",
) {
  await mkdir(storageRoot(), { recursive: true, mode: 0o700 });
  const key = `${randomUUID()}.${extension}`,
    target = storagePath(key),
    temp = `${target}.pending`;
  try {
    await writeFile(temp, bytes, { mode: 0o600, flag: "wx" });
    await rename(temp, target);
    return key;
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}
export const readPrivate = (key: string) => readFile(storagePath(key));
export const deletePrivate = (key: string) =>
  rm(storagePath(key), { force: true });

// Files can outlive a crashed request before its key reaches the database. Keep
// a grace period so a live worker's atomic write cannot be mistaken for an orphan.
export async function cleanupPrivateOrphans(
  referenced: ReadonlySet<string>,
  olderThan = new Date(Date.now() - 10 * 60000),
) {
  let entries;
  try {
    entries = await readdir(storageRoot(), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  let removed = 0;
  for (const entry of entries) {
    if (
      !entry.isFile() ||
      !/^[a-f0-9-]{36}\.(png|svg)(\.pending)?$/.test(entry.name)
    )
      continue;
    const key = entry.name.replace(/\.pending$/, "");
    if (!entry.name.endsWith(".pending") && referenced.has(key)) continue;
    const file = entry.name.endsWith(".pending")
      ? `${storagePath(key)}.pending`
      : storagePath(key);
    try {
      const metadata = await stat(file);
      if (metadata.mtime > olderThan) continue;
      await rm(file, { force: true });
      removed++;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return removed;
}
export async function normalizePhoto(bytes: Buffer) {
  if (bytes.length > 6 * 1024 * 1024)
    throw new Response("Photo must be under 6 MB.", { status: 413 });
  try {
    const pipeline = sharp(bytes, {
      limitInputPixels: 20_000_000,
      failOn: "error",
    });
    const metadata = await pipeline.metadata();
    if (
      !["jpeg", "png", "webp"].includes(metadata.format || "") ||
      (metadata.pages || 1) !== 1
    )
      throw new Response("Use a single JPEG, PNG or WebP photo.", {
        status: 400,
      });
    return await pipeline
      .rotate()
      .resize({
        width: 2048,
        height: 2048,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
  } catch (error) {
    if (error instanceof Response) throw error;
    throw new Response(
      "This photo could not be decoded. Use a valid JPEG, PNG or WebP image.",
      { status: 400 },
    );
  }
}
export async function boundedBody(request: Request, maxBytes: number) {
  if (Number(request.headers.get("Content-Length") || 0) > maxBytes) {
    await request.body?.cancel().catch(() => undefined);
    throw new Response("Request too large", { status: 413 });
  }
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader(),
    chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maxBytes) {
      await reader.cancel();
      throw new Response("Request too large", { status: 413 });
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
