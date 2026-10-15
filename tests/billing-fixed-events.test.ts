import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import {
  createAppEventsSender,
  deliverOutboxEvent,
  processBillingOutbox,
  type ImageBillingEvent,
} from "../app/services/billing-events.server";

const at = new Date("2026-10-15T12:00:00Z");
const start = new Date("2026-10-01T00:00:00Z");
const end = new Date("2026-10-31T00:00:00Z");
const fixedEvent: ImageBillingEvent = {
  shopGid: "gid://shopify/Shop/123",
  eventHandle: "extra_image_cost",
  occurredAt: at,
  idempotencyKey: "image_fixed_output_1",
  value: "0.20",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const auth = () => json({ access_token: "test-token", expires_in: 3599 });
function scriptedFetch(responses: (Response | Error)[]) {
  const requests: { url: string; options?: RequestInit }[] = [];
  const fetcher = (async (url, options) => {
    requests.push({ url: String(url), options });
    const response = responses.shift();
    if (!response) throw new Error("Unexpected network request");
    if (response instanceof Error) throw response;
    return response;
  }) as typeof fetch;
  return { fetcher, requests };
}
function senderFor(fetcher: typeof fetch) {
  return createAppEventsSender({
    clientId: "test-app",
    clientSecret: "test-secret",
    fetcher,
    now: () => at.getTime(),
  });
}

let temporary: string;
let db: (typeof import("../app/db.server"))["default"];
before(async () => {
  await mkdir(resolve("work"), { recursive: true });
  temporary = await mkdtemp(join(resolve("work"), "billing-fixed-events-db-"));
  const database = join(temporary, "test.sqlite");
  await writeFile(database, "");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  process.env.DEMO_MODE = "false";
  process.env.NODE_ENV = "test";
  const result = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  db = (await import("../app/db.server")).default;
});
beforeEach(async () => {
  process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED = "true";
  await db.shop.deleteMany();
});
after(async () => {
  await db?.$disconnect();
  if (temporary) {
    assert.ok(resolve(temporary).startsWith(resolve("work") + sep));
    await rm(temporary, { recursive: true, force: true });
  }
});

test("fixed cost sends exact quoted decimal units with immutable key and timestamp", async () => {
  const transport = scriptedFetch([auth(), json({ success: true }, 202)]);
  assert.deepEqual(await senderFor(transport.fetcher)(fixedEvent), {
    state: "accepted",
  });
  assert.deepEqual(JSON.parse(String(transport.requests[1].options?.body)), {
    shop_id: fixedEvent.shopGid,
    event_handle: "extra_image_cost",
    timestamp: at.toISOString(),
    idempotency_key: fixedEvent.idempotencyKey,
    attributes: { value: "0.20" },
  });
});

test("fixed cost rejects floats, noncanonical decimals, zero and excessive values before any request", async () => {
  const transport = scriptedFetch([]);
  const sender = senderFor(transport.fetcher);
  for (const value of [
    0.2,
    1,
    0,
    -1,
    "0",
    "0.00",
    "-0.20",
    "+0.20",
    "00.20",
    "0.2",
    "0.200",
    ".20",
    "1e-2",
    " 0.20",
    "0.20 ",
    "NaN",
    "Infinity",
    "100000.01",
    "1000000.00",
    "1.01\n",
  ]) {
    assert.equal(
      (await sender({ ...fixedEvent, value })).state,
      "blocked",
      String(value),
    );
  }
  assert.equal(
    (await sender({ ...fixedEvent, eventHandle: "image_generated" })).state,
    "blocked",
    "legacy meters must never accept decimal-string quantities",
  );
  assert.equal(transport.requests.length, 0);
});

test("fixed cost accepts exact canonical cent bounds without converting the wire value", async () => {
  const transport = scriptedFetch([
    auth(),
    json({ success: true }, 202),
    json({ success: true }, 202),
  ]);
  const sender = senderFor(transport.fetcher);
  for (const value of ["0.01", "100000.00"]) {
    assert.equal((await sender({ ...fixedEvent, value })).state, "accepted");
    assert.equal(
      JSON.parse(String(transport.requests.at(-1)?.options?.body)).attributes
        .value,
      value,
    );
  }
});

test("ambiguous fixed delivery retries exactly the same decimal, timestamp and event key", async () => {
  const transport = scriptedFetch([
    auth(),
    new Error("Request accepted but response lost"),
    json({ success: true }, 202),
  ]);
  const sender = senderFor(transport.fetcher);
  const event = { ...fixedEvent, id: "outbox-fixed", attempts: 1 };
  const first = await deliverOutboxEvent(event, sender, at);
  assert.equal(first.status, "pending");
  assert.equal(first.acceptedAt, null);
  const second = await deliverOutboxEvent(
    { ...event, attempts: 2 },
    sender,
    first.nextAttemptAt,
  );
  assert.equal(second.status, "accepted");
  assert.equal(
    transport.requests[1].options?.body,
    transport.requests[2].options?.body,
  );
});

test("legacy integer events and negative corrections preserve their wire values on retries", async () => {
  const transport = scriptedFetch([
    auth(),
    json({ success: true }, 202),
    json({ success: true }, 202),
    json({ success: true }, 202),
  ]);
  const sender = senderFor(transport.fetcher);
  const event = { ...fixedEvent, eventHandle: "image_generated", value: 1 };
  assert.equal((await sender(event)).state, "accepted");
  assert.equal((await sender(event)).state, "accepted");
  assert.equal(
    transport.requests[1].options?.body,
    transport.requests[2].options?.body,
  );
  assert.equal((await sender({ ...event, value: -1 })).state, "accepted");
  assert.equal(
    JSON.parse(String(transport.requests[3].options?.body)).attributes.value,
    -1,
  );
});

async function pendingEvent(model = "fixed_extra_cost_v1") {
  const fixed = model === "fixed_extra_cost_v1";
  const shop = await db.shop.create({
    data: {
      domain: "fixed-events.myshopify.com",
      name: "Billing events test",
      shopifyShopId: fixedEvent.shopGid,
      subscriptionStatus: "active",
      billingModel: model,
      planKey: "starter",
      periodStart: start,
      periodEnd: end,
    },
  });
  const period = await db.usagePeriod.create({
    data: { shopId: shop.id, start, end, billingModel: model },
  });
  const job = await db.generationJob.create({
    data: {
      shopId: shop.id,
      periodId: period.id,
      idempotencyKey: "test-image",
      status: "succeeded",
      prompt: "Test image",
      style: "quiet",
      inputJson: "{}",
    },
  });
  const usage = await db.usageEvent.create({
    data: {
      shopId: shop.id,
      jobId: job.id,
      periodId: period.id,
      createdAt: at,
    },
  });
  const outbox = await db.billingOutbox.create({
    data: {
      shopId: shop.id,
      usageEventId: usage.id,
      idempotencyKey: fixedEvent.idempotencyKey,
      eventHandle: fixed ? "extra_image_cost" : "image_generated",
      value: fixed ? 0 : 1,
      valueDecimal: fixed ? "0.20" : null,
      nextAttemptAt: at,
    },
  });
  return { shop, period, usage, outbox };
}

test("outbox preserves a reserved fixed price across a same-cycle plan change and retry", async () => {
  const { shop, outbox } = await pendingEvent();
  const sent: ImageBillingEvent[] = [];
  const first = await processBillingOutbox({
    now: at,
    sender: async (event) => {
      sent.push(event);
      return { state: "retry", reason: "Connection failed" };
    },
  });
  assert.equal(first.pending, 1);
  await db.shop.update({ where: { id: shop.id }, data: { planKey: "growth" } });
  const second = await processBillingOutbox({
    now: new Date(at.getTime() + 10_000),
    sender: async (event) => {
      sent.push(event);
      return { state: "accepted" };
    },
  });
  assert.equal(second.accepted, 1);
  assert.equal(sent[0].value, "0.20");
  assert.equal(sent[1].value, "0.20");
  assert.equal(sent[0].idempotencyKey, outbox.idempotencyKey);
  assert.equal(sent[1].idempotencyKey, outbox.idempotencyKey);
  assert.equal(sent[0].occurredAt.getTime(), at.getTime());
  assert.equal(sent[1].occurredAt.getTime(), at.getTime());
});

test("fixed and legacy outbox events block when Shopify replaces a still-open local cycle", async () => {
  for (const model of ["fixed_extra_cost_v1", "graduated_images"]) {
    await db.shop.deleteMany();
    const { shop, outbox } = await pendingEvent(model);
    await db.shop.update({
      where: { id: shop.id },
      data: {
        periodStart: new Date("2026-10-15T11:00:00Z"),
        periodEnd: new Date("2026-11-14T11:00:00Z"),
      },
    });
    const result = await processBillingOutbox({
      now: at,
      sender: async () => {
        assert.fail("A replaced cycle must never reach Shopify");
      },
    });
    assert.equal(result.blocked, 1);
    const blocked = await db.billingOutbox.findUniqueOrThrow({
      where: { id: outbox.id },
    });
    assert.equal(blocked.status, "blocked");
    assert.match(blocked.lastError || "", /current open billing cycle/);
    assert.equal(blocked.idempotencyKey, outbox.idempotencyKey);
    assert.equal(blocked.valueDecimal, outbox.valueDecimal);
    assert.equal(blocked.usageEventId, outbox.usageEventId);
  }
});

test("outbox cannot deliver a persisted event against a different billing model", async () => {
  const { shop, outbox } = await pendingEvent();
  await db.shop.update({
    where: { id: shop.id },
    data: { billingModel: "graduated_images" },
  });
  const result = await processBillingOutbox({
    now: at,
    sender: async () => {
      assert.fail("A different billing model must never receive the event");
    },
  });
  assert.equal(result.blocked, 1);
  const blocked = await db.billingOutbox.findUniqueOrThrow({
    where: { id: outbox.id },
  });
  assert.match(blocked.lastError || "", /current billing model/);
  assert.equal(blocked.valueDecimal, "0.20");
  assert.equal(blocked.idempotencyKey, outbox.idempotencyKey);
});

test("outbox rejects malformed decimal storage even with an injected sender", async () => {
  const { outbox } = await pendingEvent();
  await db.billingOutbox.update({
    where: { id: outbox.id },
    data: { valueDecimal: "2e-1" },
  });
  assert.equal(
    (
      await processBillingOutbox({
        now: at,
        sender: async () => {
          assert.fail(
            "Malformed persisted amounts must never leave the outbox",
          );
        },
      })
    ).blocked,
    1,
  );
});

test("disabled fixed billing leaves the event pending without changing its immutable fields", async () => {
  const { outbox } = await pendingEvent();
  process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED = "false";
  const result = await processBillingOutbox({
    now: at,
    sender: async () => {
      assert.fail("Disabled fixed billing must never submit usage");
    },
  });
  assert.deepEqual(result, {
    processed: 0,
    accepted: 0,
    pending: 0,
    blocked: 0,
  });
  assert.deepEqual(
    await db.billingOutbox.findUniqueOrThrow({ where: { id: outbox.id } }),
    outbox,
  );
});
