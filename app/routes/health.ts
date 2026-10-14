import prisma from "../db.server";
import { access, constants } from "node:fs/promises";
import { resolve } from "node:path";
export async function loader() {
  try {
    await prisma.generationJob.findFirst({ select: { id: true } });
    if (process.env.NODE_ENV === "production") {
      await access(
        resolve(process.env.PRIVATE_STORAGE_PATH || "./storage/private"),
        constants.R_OK | constants.W_OK,
      );
    }
    return new Response("ok", {
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" },
    });
  } catch {
    return new Response("unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
