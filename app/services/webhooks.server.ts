import prisma from "../db.server";
import { purgeShop, setShopStatus } from "./core.server";
import { deletePrivate } from "./storage.server";
export async function removeShopImages(shopId: string) {
  const jobs = await prisma.generationJob.findMany({
    where: { shopId },
    select: { sourceKey: true, outputKey: true },
  });
  for (const job of jobs) {
    if (job.sourceKey) await deletePrivate(job.sourceKey);
    if (job.outputKey) await deletePrivate(job.outputKey);
  }
  await prisma.generationJob.updateMany({
    where: { shopId },
    data: {
      sourceKey: null,
      outputKey: null,
      prompt: "[deleted]",
      inputJson: "{}",
    },
  });
}
export async function uninstallShop(domain: string) {
  const shop = await prisma.shop.findUnique({ where: { domain } });
  if (shop) {
    await setShopStatus(shop.id, "uninstalled", "shopify-webhook");
    await removeShopImages(shop.id);
  }
  await prisma.session.deleteMany({ where: { shop: domain } });
}
export async function redactShop(domain: string) {
  const shop = await prisma.shop.findUnique({ where: { domain } });
  if (shop) {
    // Stop new reservations and completions before erasing image references.
    await setShopStatus(shop.id, "uninstalled", "shopify-redaction");
    await removeShopImages(shop.id);
  }
  await purgeShop(domain);
}
export async function webhookAlreadyHandled(id: string | null) {
  return id
    ? !!(await prisma.webhookReceipt.findUnique({ where: { id } }))
    : false;
}
export async function recordWebhook(
  id: string | null,
  topic: string,
  shop: string,
) {
  if (id)
    await prisma.webhookReceipt.upsert({
      where: { id },
      create: { id, topic, shop },
      update: {},
    });
}
