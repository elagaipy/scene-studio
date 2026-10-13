import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { requireMerchant } from "../services/access.server";
import { readPrivate } from "../services/storage.server";
export async function loader({ request, params }: LoaderFunctionArgs) {
  const { shop } = await requireMerchant(request);
  const job = await prisma.generationJob.findFirst({
    where: { id: params.id, shopId: shop.id, status: "succeeded" },
  });
  if (!job?.outputKey || !job.expiresAt || job.expiresAt <= new Date())
    throw new Response("Preview expired", { status: 410 });
  try {
    return new Response(new Uint8Array(await readPrivate(job.outputKey)), {
      headers: {
        "Content-Type": job.outputKey.endsWith(".svg")
          ? "image/svg+xml"
          : "image/png",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch {
    throw new Response("Preview expired", { status: 410 });
  }
}
