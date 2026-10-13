import db from "../app/db.server";
import {
  createTicket,
  ensureShop,
  replyTicket,
} from "../app/services/core.server";

if (process.env.DEMO_MODE !== "true" || process.env.NODE_ENV === "production") {
  throw new Error(
    "Demo seed requires DEMO_MODE=true and cannot run in production.",
  );
}

async function seedShop(
  domain: string,
  name: string,
  generated: number,
  planKey: string,
) {
  const initial = await ensureShop(domain, name);
  const shop = await db.shop.update({
    where: { id: initial.id },
    data: {
      planKey,
      subscriptionStatus: "active",
      subscriptionSyncedAt: new Date(),
      shopifyShopId: "gid://shopify/Shop/0",
      imageLimit: planKey === "growth" ? 400 : 100,
      budgetCents: 1_000,
      widgetEnabled: true,
    },
  });
  if (await db.generationJob.count({ where: { shopId: shop.id } })) return shop;
  await db.$transaction(
    async (tx) => {
      const period = await tx.usagePeriod.create({
        data: {
          shopId: shop.id,
          start: shop.periodStart,
          end: shop.periodEnd,
          succeeded: generated,
        },
      });
      for (let index = 0; index < generated; index++) {
        const createdAt = new Date(
          Date.now() - (generated - index) * 1_800_000,
        );
        const job = await tx.generationJob.create({
          data: {
            shopId: shop.id,
            periodId: period.id,
            idempotencyKey: `demo-fixture-${index}`,
            status: "succeeded",
            prompt:
              "Demo fixture: style a dining table with selected catalog products.",
            style: ["quiet", "minimal", "celebration", "everyday"][index % 4],
            inputJson: JSON.stringify({
              demo: true,
              consent: true,
              widthCm: 120,
              products: [],
            }),
            createdAt,
          },
        });
        await tx.usageEvent.create({
          data: {
            jobId: job.id,
            shopId: shop.id,
            periodId: period.id,
            createdAt,
          },
        });
      }
      // Demo fixtures never emit billing events or reference nonexistent images.
    },
    { timeout: 15_000 },
  );
  return shop;
}

try {
  const first = await seedShop(
    "demo.myshopify.com",
    "Demo Home & Living",
    37,
    "starter",
  );
  const second = await seedShop(
    "demo-second.myshopify.com",
    "Demo Atelier Store",
    128,
    "growth",
  );
  if (!(await db.ticket.count({ where: { shopId: first.id } }))) {
    const ticket = await createTicket(
      first.id,
      "Help matching our product colors",
      "Can you help improve the plate colors in our table previews?",
      "normal",
    );
    await replyTicket(
      null,
      ticket.id,
      "Please share the product and preview. We can review the styling request together.",
      "operator",
    );
    await createTicket(
      second.id,
      "Theme setup question",
      "Where should I add the table styling app block?",
      "low",
    );
  }
  console.log(
    "Demo fixtures ready: two sample stores, simulated usage, and support conversations.",
  );
} finally {
  await db.$disconnect();
}
