import { randomUUID } from "node:crypto";

/** Immutable once persisted: retries must reuse this key, quantity and time. */
export type ImageBillingEvent = {
  shopGid: string;
  eventHandle: string;
  occurredAt: Date;
  idempotencyKey: string;
  value: number;
};

export type BillingDelivery =
  | { state: "accepted" }
  | { state: "retry"; reason: string; retryAfterMs?: number }
  | { state: "blocked"; reason: string };
export type BillingSender = (
  event: ImageBillingEvent,
) => Promise<BillingDelivery>;

type SenderOptions = {
  clientId: string;
  clientSecret: string;
  fetcher?: typeof fetch;
  now?: () => number;
};

function retryDelay(response: Response, now: number): number | undefined {
  const value = response.headers.get("Retry-After");
  if (!value) return undefined;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - now;
  return Number.isFinite(ms) && ms >= 0
    ? Math.min(ms, 24 * 3600_000)
    : undefined;
}

async function responseJson(
  response: Response,
): Promise<Record<string, unknown> | null> {
  try {
    const result: unknown = await response.json();
    return result && typeof result === "object" && !Array.isArray(result)
      ? (result as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function responseFailure(
  response: Response,
  stage: string,
  now: number,
): BillingDelivery {
  const reason = `${stage}: HTTP ${response.status}`;
  if (
    response.status === 429 ||
    response.status >= 500 ||
    response.status === 408
  ) {
    return { state: "retry", reason, retryAfterMs: retryDelay(response, now) };
  }
  return { state: "blocked", reason };
}

/** Uses app credentials, not the shop's Admin token or the Partner API token. */
export function createAppEventsSender(options: SenderOptions): BillingSender {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;
  let token: { value: string; expiresAt: number } | undefined;
  let tokenRequest: Promise<BillingDelivery | string> | undefined;

  async function obtainToken(): Promise<BillingDelivery | string> {
    if (token && token.expiresAt > now() + 30_000) return token.value;
    if (tokenRequest) return tokenRequest;
    tokenRequest = (async () => {
      try {
        const response = await fetcher(
          "https://api.shopify.com/auth/access_token",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              client_id: options.clientId,
              client_secret: options.clientSecret,
              grant_type: "client_credentials",
            }),
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (!response.ok)
          return responseFailure(response, "App Events authentication", now());
        const body = await responseJson(response);
        if (
          !body ||
          typeof body.access_token !== "string" ||
          !body.access_token ||
          typeof body.expires_in !== "number" ||
          !Number.isFinite(body.expires_in) ||
          body.expires_in <= 0
        ) {
          return {
            state: "retry" as const,
            reason: "Invalid App Events authentication response",
          };
        }
        token = {
          value: body.access_token,
          expiresAt: now() + body.expires_in * 1000,
        };
        return token.value;
      } catch {
        return {
          state: "retry" as const,
          reason: "App Events authentication connection failed",
        };
      }
    })();
    try {
      return await tokenRequest;
    } finally {
      tokenRequest = undefined;
    }
  }

  return async (event) => {
    if (!options.clientId || !options.clientSecret) {
      return {
        state: "blocked",
        reason: "App Events credentials are not configured",
      };
    }
    if (
      !/^gid:\/\/shopify\/Shop\/\d+$/.test(event.shopGid) ||
      !event.eventHandle ||
      event.eventHandle.startsWith("shopify.") ||
      !event.idempotencyKey ||
      event.idempotencyKey.length > 64 ||
      !Number.isSafeInteger(event.value) ||
      event.value === 0 ||
      !Number.isFinite(event.occurredAt.getTime()) ||
      event.occurredAt.getTime() > now() + 300_000
    ) {
      return {
        state: "blocked",
        reason: "Invalid immutable image billing event",
      };
    }
    const payload = JSON.stringify({
      shop_id: event.shopGid,
      event_handle: event.eventHandle,
      timestamp: event.occurredAt.toISOString(),
      idempotency_key: event.idempotencyKey,
      attributes: { value: event.value },
    });

    for (
      let authenticationAttempt = 0;
      authenticationAttempt < 2;
      authenticationAttempt++
    ) {
      const bearer = await obtainToken();
      if (typeof bearer !== "string") return bearer;
      try {
        const response = await fetcher(
          "https://api.shopify.com/app/2026-10/events",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${bearer}`,
            },
            body: payload,
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (response.status === 401 && authenticationAttempt === 0) {
          token = undefined;
          continue;
        }
        if (response.status !== 202)
          return responseFailure(response, "App Events delivery", now());
        const body = await responseJson(response);
        // 202 means accepted for asynchronous processing. It is never proof of billing.
        if (body?.success === true) return { state: "accepted" };
        return { state: "retry", reason: "App Events did not confirm receipt" };
      } catch {
        return {
          state: "retry",
          reason: "App Events delivery connection failed",
        };
      }
    }
    return {
      state: "blocked",
      reason: "App Events authentication was rejected",
    };
  };
}

export function billingBackoffMs(attempts: number, retryAfterMs = 0): number {
  const exponent = Math.min(Math.max(attempts - 1, 0), 10);
  return Math.max(
    Math.min(5_000 * 2 ** exponent, 3600_000),
    Math.max(0, retryAfterMs),
  );
}

export type OutboxEvent = ImageBillingEvent & { id: string; attempts: number };
export type OutboxResult = {
  status: "accepted" | "pending" | "blocked";
  acceptedAt: Date | null;
  nextAttemptAt: Date;
  lastError: string | null;
};

/** Pure delivery decision, injectable for transport/error/idempotency tests. */
export async function deliverOutboxEvent(
  event: OutboxEvent,
  sender: BillingSender,
  now = new Date(),
): Promise<OutboxResult> {
  let result: BillingDelivery;
  try {
    result = await sender(event);
  } catch {
    result = { state: "retry", reason: "Billing sender connection failed" };
  }
  if (result.state === "accepted") {
    return {
      status: "accepted",
      acceptedAt: now,
      nextAttemptAt: now,
      lastError: null,
    };
  }
  return {
    status: result.state === "blocked" ? "blocked" : "pending",
    acceptedAt: null,
    nextAttemptAt: new Date(
      now.getTime() +
        (result.state === "retry"
          ? billingBackoffMs(event.attempts, result.retryAfterMs)
          : 0),
    ),
    lastError: result.reason.slice(0, 500),
  };
}

export async function processBillingOutbox(
  options: {
    limit?: number;
    sender?: BillingSender;
    now?: Date;
  } = {},
) {
  const summary = { processed: 0, accepted: 0, pending: 0, blocked: 0 };
  // Local preview must never send usage to Shopify, even if credentials are present.
  if (process.env.DEMO_MODE === "true") {
    if (process.env.NODE_ENV === "production")
      throw new Error("DEMO_MODE must be disabled in production.");
    return summary;
  }
  const { default: db } = await import("../db.server");
  const now = options.now ?? new Date();
  const leaseExpired = new Date(now.getTime() - 5 * 60_000);
  const due = {
    OR: [
      { status: "pending", nextAttemptAt: { lte: now } },
      { status: "sending", lockedAt: { lte: leaseExpired } },
      { status: "sending", lockedAt: null },
    ],
    shop: {
      subscriptionStatus: { in: ["active", "trial", "cancelled"] },
    },
  };
  const rows = await db.billingOutbox.findMany({
    where: due,
    take: Math.min(Math.max(Math.floor(options.limit ?? 25), 1), 100),
    orderBy: [{ nextAttemptAt: "asc" }, { createdAt: "asc" }],
    include: { shop: true, usageEvent: { include: { period: true } } },
  });
  const sender =
    options.sender ??
    createAppEventsSender({
      clientId: process.env.SHOPIFY_API_KEY || "",
      clientSecret: process.env.SHOPIFY_API_SECRET || "",
    });
  for (const row of rows) {
    const leaseToken = randomUUID();
    const claimed = await db.billingOutbox.updateMany({
      where: { id: row.id, ...due },
      data: {
        status: "sending",
        leaseToken,
        lockedAt: now,
        attempts: { increment: 1 },
      },
    });
    if (!claimed.count) continue;
    const currentShop = await db.shop.findUnique({
      where: { id: row.shopId },
      select: { subscriptionStatus: true },
    });
    if (
      !currentShop ||
      !["active", "trial", "cancelled"].includes(currentShop.subscriptionStatus)
    ) {
      // Verification may change between selecting and claiming a row. Preserve
      // its event key/time and return the lease without admitting a submission.
      await db.billingOutbox.updateMany({
        where: { id: row.id, status: "sending", leaseToken },
        data: {
          status: "pending",
          lockedAt: null,
          leaseToken: null,
          attempts: { decrement: 1 },
        },
      });
      continue;
    }
    const event: OutboxEvent = {
      id: row.id,
      shopGid: row.shop.shopifyShopId || "",
      eventHandle: row.eventHandle,
      occurredAt: row.usageEvent.createdAt,
      idempotencyKey: row.idempotencyKey,
      value: row.value,
      attempts: row.attempts + 1,
    };
    const cycle = row.usageEvent.period;
    const result =
      cycle.end <= now ||
      event.occurredAt < cycle.start ||
      event.occurredAt >= cycle.end
        ? {
            status: "blocked" as const,
            acceptedAt: null,
            nextAttemptAt: now,
            lastError:
              "The image event is outside an open billing cycle. Review the billing record; do not change its timestamp.",
          }
        : await deliverOutboxEvent(event, sender, options.now ?? new Date());
    const updated = await db.billingOutbox.updateMany({
      where: { id: row.id, status: "sending", leaseToken },
      data: { ...result, lockedAt: null, leaseToken: null },
    });
    if (updated.count) {
      summary.processed++;
      summary[result.status]++;
    }
  }
  return summary;
}
