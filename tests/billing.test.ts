import assert from "node:assert/strict";
import test from "node:test";
import {
  billingBackoffMs,
  createAppEventsSender,
  deliverOutboxEvent,
  type ImageBillingEvent,
} from "../app/services/billing-events.server";
import {
  BillingConfigurationError,
  BillingUnavailableError,
  decodeActiveSubscription,
  pricingUrl,
  subscriptionPatch,
} from "../app/services/billing.server";

const at = new Date("2026-10-13T12:00:00Z");
const event: ImageBillingEvent = {
  shopGid: "gid://shopify/Shop/123",
  eventHandle: "image_generated",
  occurredAt: at,
  idempotencyKey: "image_job123_output1",
  value: 1,
};

function scriptedFetch(responses: Response[]) {
  const requests: { url: string; options?: RequestInit }[] = [];
  const fetcher = (async (url, options) => {
    requests.push({ url: String(url), options });
    const response = responses.shift();
    if (!response) throw new Error("Unexpected network request");
    return response;
  }) as typeof fetch;
  return { fetcher, requests };
}

const json = (body: unknown, status = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(body), { status, headers });
const auth = () => json({ access_token: "test-token", expires_in: 3599 });

test("sends image count to stable App Events with immutable key and completion time", async () => {
  const transport = scriptedFetch([
    auth(),
    json({ success: true }, 202),
    json({ success: true }, 202),
  ]);
  const sender = createAppEventsSender({
    clientId: "test-app",
    clientSecret: "test-secret",
    fetcher: transport.fetcher,
    now: () => at.getTime(),
  });
  assert.deepEqual(await sender(event), { state: "accepted" });
  assert.deepEqual(await sender(event), { state: "accepted" });
  assert.equal(transport.requests.length, 3, "cached token used for retry");
  const first = transport.requests[1];
  assert.equal(first.url, "https://api.shopify.com/app/2026-10/events");
  assert.deepEqual(JSON.parse(String(first.options?.body)), {
    shop_id: event.shopGid,
    event_handle: "image_generated",
    timestamp: at.toISOString(),
    idempotency_key: event.idempotencyKey,
    attributes: { value: 1 },
  });
  assert.equal(first.options?.body, transport.requests[2].options?.body);
});

test("202 without success true is not accepted, and acceptance is not called billed", async () => {
  const transport = scriptedFetch([auth(), json({ success: false }, 202)]);
  const sender = createAppEventsSender({
    clientId: "test-app",
    clientSecret: "test-secret",
    fetcher: transport.fetcher,
    now: () => at.getTime(),
  });
  const result = await deliverOutboxEvent(
    { ...event, id: "outbox1", attempts: 1 },
    sender,
    at,
  );
  assert.equal(result.status, "pending");
  assert.equal(result.acceptedAt, null);
});

test("transient throttle honors Retry-After and permanent validation errors block", async () => {
  const transport = scriptedFetch([
    auth(),
    json({}, 429, { "Retry-After": "60" }),
    json({}, 422),
  ]);
  const sender = createAppEventsSender({
    clientId: "test-app",
    clientSecret: "test-secret",
    fetcher: transport.fetcher,
    now: () => at.getTime(),
  });
  const first = await deliverOutboxEvent(
    { ...event, id: "outbox1", attempts: 2 },
    sender,
    at,
  );
  assert.equal(first.status, "pending");
  assert.equal(first.nextAttemptAt.getTime(), at.getTime() + 60_000);
  const second = await deliverOutboxEvent(
    { ...event, id: "outbox1", attempts: 3 },
    sender,
    at,
  );
  assert.equal(second.status, "blocked");
  assert.equal(second.acceptedAt, null);
});

test("expired bearer is refreshed once and keeps the original image payload", async () => {
  const transport = scriptedFetch([
    auth(),
    json({}, 401),
    auth(),
    json({ success: true }, 202),
  ]);
  const sender = createAppEventsSender({
    clientId: "test-app",
    clientSecret: "test-secret",
    fetcher: transport.fetcher,
    now: () => at.getTime(),
  });
  assert.deepEqual(await sender(event), { state: "accepted" });
  assert.equal(
    transport.requests[1].options?.body,
    transport.requests[3].options?.body,
  );
});

test("bad image identifiers and zero usage never reach Shopify", async () => {
  const transport = scriptedFetch([]);
  const sender = createAppEventsSender({
    clientId: "test-app",
    clientSecret: "test-secret",
    fetcher: transport.fetcher,
    now: () => at.getTime(),
  });
  assert.equal((await sender({ ...event, value: 0 })).state, "blocked");
  assert.equal(
    (await sender({ ...event, shopGid: "https://attacker.example" })).state,
    "blocked",
  );
  assert.equal(
    (await sender({ ...event, idempotencyKey: "a".repeat(65) })).state,
    "blocked",
  );
  assert.equal(
    (await sender({ ...event, occurredAt: new Date(at.getTime() + 300_001) }))
      .state,
    "blocked",
  );
  assert.equal(transport.requests.length, 0);
});

test("network ambiguity retries the same persisted event without counting twice locally", async () => {
  const calls: ImageBillingEvent[] = [];
  const result = await deliverOutboxEvent(
    { ...event, id: "outbox1", attempts: 1 },
    async (value) => {
      calls.push(value);
      throw new Error("Timeout after submission");
    },
    at,
  );
  assert.equal(result.status, "pending");
  assert.equal(calls[0].idempotencyKey, event.idempotencyKey);
  assert.equal(result.nextAttemptAt.getTime(), at.getTime() + 5_000);
  assert.equal(billingBackoffMs(100), 3600_000);
});

const snapshot = {
  planKey: "trial",
  imageLimit: 10,
  createdAt: new Date("2026-10-01T00:00:00Z"),
  periodStart: new Date("2026-10-01T00:00:00Z"),
  periodEnd: new Date("2026-10-31T00:00:00Z"),
};
const handles = {
  trial: "trial-monthly",
  starter: "starter-monthly",
  growth: "growth-monthly",
  scale: "scale-monthly",
};
function activeResponse() {
  return {
    data: {
      activeSubscription: {
        billingPeriod: "EVERY_30_DAYS",
        cancelAtEndOfCycle: false,
        trialEndsAt: null as string | null,
        currentBillingCycle: {
          startTime: "2026-10-01T00:00:00Z",
          endTime: "2026-10-31T00:00:00Z",
        } as { startTime: string; endTime: string } | null,
        items: [
          {
            handle: "starter-monthly",
            price: {
              __typename: "FlatRatePrice",
              active: true,
              currency: "USD",
              amount: "19.00",
            },
          },
          {
            handle: "image_generated",
            price: {
              __typename: "TieredPrice",
              active: true,
              currency: "USD",
              tiersMode: "GRADUATED",
              tiers: [
                {
                  upTo: 100 as number | null,
                  amount: "0.0",
                  amountPerUnit: "0.0",
                },
                {
                  upTo: null as number | null,
                  amount: "0.0",
                  amountPerUnit: "0.20",
                },
              ],
            },
          },
        ],
      },
    },
  };
}

test("verified recurring handle and image tiers grant only the current monthly period", () => {
  const subscription = decodeActiveSubscription(activeResponse());
  const result = subscriptionPatch(subscription, snapshot, handles, at);
  assert.equal(result.planKey, "starter");
  assert.equal(result.subscriptionStatus, "active");
  assert.equal(result.imageLimit, 100);
  assert.equal(result.periodStart?.toISOString(), "2026-10-01T00:00:00.000Z");
  assert.equal(result.periodEnd?.toISOString(), "2026-10-31T00:00:00.000Z");
});

test("retired catalog prices remain valid on an exact active production contract", () => {
  const environment = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    for (const active of [
      [false, true],
      [true, false],
      [false, false],
    ]) {
      const raw = activeResponse();
      raw.data.activeSubscription.items.forEach((item, index) => {
        item.price.active = active[index];
      });
      const result = subscriptionPatch(
        decodeActiveSubscription(raw),
        snapshot,
        handles,
        at,
      );
      assert.equal(result.planKey, "starter");
      assert.equal(result.subscriptionStatus, "active");
      assert.equal(
        result.periodStart?.getTime(),
        snapshot.periodStart.getTime(),
      );
      assert.equal(result.periodEnd?.getTime(), snapshot.periodEnd.getTime());
    }
  } finally {
    if (environment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = environment;
  }
});

test("retired contract prices still enforce production amounts and reject duplicate items", () => {
  const environment = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const mutations = [
      (raw: ReturnType<typeof activeResponse>) => {
        raw.data.activeSubscription.items[0].price.amount = "0.00";
      },
      (raw: ReturnType<typeof activeResponse>) => {
        raw.data.activeSubscription.items[1].price.tiers![1].amountPerUnit =
          "0.21";
      },
      (raw: ReturnType<typeof activeResponse>) => {
        raw.data.activeSubscription.items[0].price.currency = "EUR";
      },
      (raw: ReturnType<typeof activeResponse>) => {
        raw.data.activeSubscription.items[1].price.tiers![0].upTo = 101;
      },
      (raw: ReturnType<typeof activeResponse>) => {
        raw.data.activeSubscription.items[1].price.tiersMode = "VOLUME";
      },
      (raw: ReturnType<typeof activeResponse>) => {
        raw.data.activeSubscription.billingPeriod = "ANNUAL";
      },
      (raw: ReturnType<typeof activeResponse>) => {
        raw.data.activeSubscription.items[0].handle = "unknown-contract";
      },
      ...[0, 1].map((index) => (raw: ReturnType<typeof activeResponse>) => {
        const duplicate = structuredClone(
          raw.data.activeSubscription.items[index],
        );
        duplicate.price.active = true;
        raw.data.activeSubscription.items.push(duplicate);
      }),
    ];
    for (const mutate of mutations) {
      const raw = activeResponse();
      raw.data.activeSubscription.items.forEach((item) => {
        item.price.active = false;
      });
      mutate(raw);
      assert.throws(
        () =>
          subscriptionPatch(
            decodeActiveSubscription(raw),
            snapshot,
            handles,
            at,
          ),
        BillingConfigurationError,
      );
    }
    const malformed = activeResponse();
    Reflect.set(
      malformed.data.activeSubscription.items[0].price,
      "active",
      "false",
    );
    assert.throws(
      () => decodeActiveSubscription(malformed),
      BillingUnavailableError,
    );
  } finally {
    if (environment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = environment;
  }
});

test("scheduled paid and free changes preserve the current paid allowance until Shopify activates them", () => {
  const current = {
    ...snapshot,
    planKey: "starter",
    imageLimit: 100,
    hasUsage: true,
  };
  for (const futureHandle of ["growth-monthly", "trial-monthly"]) {
    const raw = activeResponse();
    const scheduled = {
      data: {
        activeSubscription: {
          ...raw.data.activeSubscription,
          pendingUpdate: {
            billingPeriod: "EVERY_30_DAYS",
            items: [{ handle: futureHandle }],
          },
        },
      },
    };
    const result = subscriptionPatch(
      decodeActiveSubscription(scheduled),
      current,
      handles,
      at,
    );
    assert.equal(result.planKey, "starter");
    assert.equal(result.subscriptionStatus, "active");
    assert.equal(result.periodStart?.getTime(), current.periodStart.getTime());
    assert.equal(result.periodEnd?.getTime(), current.periodEnd.getTime());
    assert.equal(
      result.imageLimit,
      undefined,
      "do not reset the merchant's limit",
    );
    assert.equal(
      result.widgetEnabled,
      undefined,
      "do not pause an unchanged contract",
    );
  }
});

test("scheduled cancellation retains access only inside the verified current cycle", () => {
  const raw = activeResponse();
  raw.data.activeSubscription.cancelAtEndOfCycle = true;
  const current = {
    ...snapshot,
    planKey: "starter",
    imageLimit: 100,
    hasUsage: true,
  };
  const subscription = decodeActiveSubscription(raw);
  const result = subscriptionPatch(subscription, current, handles, at);
  assert.equal(result.planKey, "starter");
  assert.equal(result.subscriptionStatus, "active");
  assert.equal(result.periodEnd?.getTime(), current.periodEnd.getTime());
  assert.equal(result.widgetEnabled, undefined);
  assert.throws(
    () => subscriptionPatch(subscription, current, handles, current.periodEnd),
    BillingUnavailableError,
    "an expired snapshot cannot extend the paid period",
  );
  const cancelled = subscriptionPatch(
    decodeActiveSubscription({ data: { activeSubscription: null } }),
    current,
    handles,
    current.periodEnd,
  );
  assert.equal(cancelled.subscriptionStatus, "cancelled");
  assert.equal(cancelled.widgetEnabled, undefined);
  assert.equal(cancelled.periodStart, undefined);
  assert.equal(cancelled.periodEnd, undefined);
});

test("GraphQL partial errors, malformed data and unknown plans never activate a trial", () => {
  assert.throws(
    () =>
      decodeActiveSubscription({
        ...activeResponse(),
        errors: [{ message: "Throttled" }],
      }),
    BillingUnavailableError,
  );
  assert.throws(
    () => decodeActiveSubscription({ data: {} }),
    BillingUnavailableError,
  );
  assert.throws(
    () => decodeActiveSubscription({ ...activeResponse(), errors: "invalid" }),
    BillingUnavailableError,
  );
  const raw = activeResponse();
  raw.data.activeSubscription.items[0].handle = "unmapped-plan";
  assert.throws(
    () =>
      subscriptionPatch(decodeActiveSubscription(raw), snapshot, handles, at),
    BillingConfigurationError,
  );
});

test("cancelled subscription closes generation access, no fake trial or new cycle", () => {
  const result = subscriptionPatch(
    decodeActiveSubscription({ data: { activeSubscription: null } }),
    snapshot,
    handles,
    at,
  );
  assert.equal(result.subscriptionStatus, "cancelled");
  assert.equal(result.widgetEnabled, undefined);
  assert.equal(result.periodEnd, undefined);
});

test("authoritative no-cycle trial gives the deliberate 10-image trial entitlement", () => {
  const raw = activeResponse();
  raw.data.activeSubscription.currentBillingCycle = null;
  raw.data.activeSubscription.trialEndsAt = "2026-10-20T00:00:00Z";
  const result = subscriptionPatch(
    decodeActiveSubscription(raw),
    snapshot,
    handles,
    at,
  );
  assert.equal(result.planKey, "trial");
  assert.equal(result.subscriptionStatus, "trial");
  assert.equal(result.periodEnd?.toISOString(), "2026-10-20T00:00:00.000Z");
  raw.data.activeSubscription.trialEndsAt = null;
  assert.throws(
    () =>
      subscriptionPatch(decodeActiveSubscription(raw), snapshot, handles, at),
    BillingUnavailableError,
  );
});

test("fee, currency, allowance, overage, mode and extra items must match the local budget model", () => {
  const mutations = [
    (raw: ReturnType<typeof activeResponse>) => {
      raw.data.activeSubscription.items[0].price.amount = "99.00";
    },
    (raw: ReturnType<typeof activeResponse>) => {
      raw.data.activeSubscription.items[0].price.currency = "EUR";
    },
    (raw: ReturnType<typeof activeResponse>) => {
      raw.data.activeSubscription.items[1].price.tiers![0].upTo = 101;
    },
    (raw: ReturnType<typeof activeResponse>) => {
      raw.data.activeSubscription.items[1].price.tiers![1].amountPerUnit =
        "0.21";
    },
    (raw: ReturnType<typeof activeResponse>) => {
      raw.data.activeSubscription.items[1].price.tiersMode = "VOLUME";
    },
    (raw: ReturnType<typeof activeResponse>) => {
      raw.data.activeSubscription.items.push(
        raw.data.activeSubscription.items[1],
      );
    },
    (raw: ReturnType<typeof activeResponse>) => {
      raw.data.activeSubscription.billingPeriod = "ANNUAL";
    },
  ];
  for (const mutate of mutations) {
    const raw = activeResponse();
    mutate(raw);
    assert.throws(
      () =>
        subscriptionPatch(decodeActiveSubscription(raw), snapshot, handles, at),
      BillingConfigurationError,
    );
  }
  const reversed = activeResponse();
  reversed.data.activeSubscription.items[1].price.tiers!.reverse();
  assert.equal(
    subscriptionPatch(decodeActiveSubscription(reversed), snapshot, handles, at)
      .planKey,
    "starter",
  );
});

test("hosted pricing rejects hostile domains, arbitrary handles and unsupported plan keys", () => {
  const previous = process.env.SHOPIFY_APP_HANDLE;
  try {
    process.env.SHOPIFY_APP_HANDLE = "image-studio";
    assert.equal(
      pricingUrl("my-shop.myshopify.com", "starter"),
      "https://admin.shopify.com/store/my-shop/charges/image-studio/pricing_plans",
    );
    for (const domain of [
      "https://my-shop.myshopify.com",
      "shop.myshopify.com.attacker.example",
      "shop.myshopify.com/path",
      "../evil",
    ]) {
      assert.throws(() => pricingUrl(domain), BillingConfigurationError);
    }
    assert.throws(
      () => pricingUrl("my-shop.myshopify.com", "unknown"),
      BillingConfigurationError,
    );
    process.env.SHOPIFY_APP_HANDLE = "../../evil";
    assert.throws(
      () => pricingUrl("my-shop.myshopify.com"),
      BillingConfigurationError,
    );
  } finally {
    if (previous === undefined) delete process.env.SHOPIFY_APP_HANDLE;
    else process.env.SHOPIFY_APP_HANDLE = previous;
  }
});

test("no-charge test prices require the opt-in exact shop and never bypass production pricing", () => {
  const names = [
    "SHOPIFY_NO_CHARGE_TESTING",
    "SHOPIFY_TEST_STORE_DOMAINS",
    "NODE_ENV",
  ];
  const previous = Object.fromEntries(
    names.map((name) => [name, process.env[name]]),
  );
  const raw = activeResponse();
  raw.data.activeSubscription.items[0].price.amount = "0.0";
  raw.data.activeSubscription.items[1].price.tiers![1].amountPerUnit = "0.0";
  const subscription = decodeActiveSubscription(raw);
  try {
    process.env.NODE_ENV = "development";
    process.env.SHOPIFY_TEST_STORE_DOMAINS = "test-shop.myshopify.com";
    delete process.env.SHOPIFY_NO_CHARGE_TESTING;
    assert.throws(
      () =>
        subscriptionPatch(
          subscription,
          snapshot,
          handles,
          at,
          "test-shop.myshopify.com",
        ),
      BillingConfigurationError,
    );
    process.env.SHOPIFY_NO_CHARGE_TESTING = "true";
    assert.equal(
      subscriptionPatch(
        subscription,
        snapshot,
        handles,
        at,
        "test-shop.myshopify.com",
      ).planKey,
      "starter",
    );
    assert.throws(
      () =>
        subscriptionPatch(
          subscription,
          snapshot,
          handles,
          at,
          "another-shop.myshopify.com",
        ),
      BillingConfigurationError,
    );
    process.env.NODE_ENV = "production";
    assert.throws(
      () =>
        subscriptionPatch(
          subscription,
          snapshot,
          handles,
          at,
          "test-shop.myshopify.com",
        ),
      BillingConfigurationError,
    );
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});

test("mid-cycle paid changes with usage stay paused, a genuine new cycle adopts the plan", () => {
  const raw = activeResponse();
  raw.data.activeSubscription.items[0].handle = "growth-monthly";
  raw.data.activeSubscription.items[0].price.amount = "49.00";
  raw.data.activeSubscription.items[1].price.tiers![0].upTo = 400;
  raw.data.activeSubscription.items[1].price.tiers![1].amountPerUnit = "0.15";
  const paidSnapshot = {
    ...snapshot,
    planKey: "starter",
    imageLimit: 100,
    hasUsage: true,
  };
  const held = subscriptionPatch(
    decodeActiveSubscription(raw),
    paidSnapshot,
    handles,
    at,
  );
  assert.equal(held.subscriptionStatus, "reconciliation_required");
  assert.equal(held.planKey, "starter");
  assert.equal(held.widgetEnabled, undefined);
  assert.equal(
    subscriptionPatch(decodeActiveSubscription(raw), paidSnapshot, handles, at)
      .subscriptionStatus,
    "reconciliation_required",
  );
  assert.equal(
    subscriptionPatch(
      decodeActiveSubscription(raw),
      { ...paidSnapshot, hasUsage: false },
      handles,
      at,
    ).planKey,
    "growth",
  );
  raw.data.activeSubscription.currentBillingCycle = {
    startTime: "2026-10-31T00:00:00Z",
    endTime: "2026-11-30T00:00:00Z",
  };
  const refreshed = subscriptionPatch(
    decodeActiveSubscription(raw),
    paidSnapshot,
    handles,
    new Date("2026-11-01T00:00:00Z"),
  );
  assert.equal(refreshed.planKey, "growth");
  assert.equal(refreshed.subscriptionStatus, "active");
});
