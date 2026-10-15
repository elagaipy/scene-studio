import { Prisma, type CustomPlanAssignment } from "@prisma/client";
import db from "../db.server";
import {
  CUSTOM_PLAN_SOURCE,
  isActiveCustomPlanAssignment,
} from "../domain/custom-plans";

export class CustomPlanError extends Error {
  constructor(
    message: string,
    public code: string,
    public status = 400,
  ) {
    super(message);
    this.name = "CustomPlanError";
  }
}

export type CustomPlanInput = {
  name: string;
  description: string;
  includedImages: number;
  durationDays: number;
};

type MutationInput = {
  shopId: string;
  reason: string;
  actor: string;
  requestKey: string;
  expectedUpdatedAt: Date | string;
};
export type ActivateCustomPlanInput = MutationInput & { planId: string };
export type RevokeCustomPlanInput = MutationInput & { assignmentId: string };

function text(value: string, label: string, min: number, max: number): string {
  if (
    typeof value !== "string" ||
    value.trim().length < min ||
    value.trim().length > max
  ) {
    throw new CustomPlanError(
      `${label} must be ${min}–${max} characters.`,
      "VALIDATION",
    );
  }
  return value.trim();
}

function integer(
  value: number,
  label: string,
  min: number,
  max: number,
): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new CustomPlanError(
      `${label} must be a whole number from ${min} to ${max}.`,
      "VALIDATION",
    );
  }
  return value;
}

function actorName(actor: string) {
  return text(actor, "Operator", 1, 150);
}

function mutationInput(input: MutationInput) {
  const requestKey = text(input.requestKey, "Request identifier", 16, 128);
  if (!/^[a-zA-Z0-9_-]+$/.test(requestKey)) {
    throw new CustomPlanError("Invalid request identifier.", "VALIDATION");
  }
  if (
    !(input.expectedUpdatedAt instanceof Date) &&
    typeof input.expectedUpdatedAt !== "string"
  ) {
    throw new CustomPlanError(
      "Refresh the merchant page before changing its plan.",
      "STALE_STATE",
      409,
    );
  }
  const expectedUpdatedAt = new Date(input.expectedUpdatedAt);
  if (!Number.isFinite(expectedUpdatedAt.getTime())) {
    throw new CustomPlanError(
      "Refresh the merchant page before changing its plan.",
      "STALE_STATE",
      409,
    );
  }
  return {
    shopId: text(input.shopId, "Store identifier", 1, 128),
    reason: text(input.reason, "Reason", 3, 500),
    actor: actorName(input.actor),
    requestKey,
    expectedUpdatedAt,
  };
}

async function transaction<T>(
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(run, { maxWait: 10_000, timeout: 15_000 });
    } catch (error) {
      const retryable =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2034", "P1008", "P2028", "P2002"].includes(error.code);
      if (!retryable) throw error;
      if (attempt >= 4) {
        throw new CustomPlanError(
          "This merchant changed while you were saving. Refresh and try again.",
          "STALE_STATE",
          409,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 25 * 2 ** attempt));
    }
  }
}

function receiptId(requestKey: string) {
  return `custom-plan-request:${requestKey}`;
}

type ReceiptPayload = {
  operation: "activate" | "revoke";
  shopId: string;
  targetId: string;
  reason: string;
  actor: string;
};

async function priorResult(
  tx: Prisma.TransactionClient,
  key: string,
  payload: ReceiptPayload,
) {
  const receipt = await tx.auditLog.findUnique({
    where: { id: receiptId(key) },
  });
  if (!receipt) return null;
  let details: { request?: ReceiptPayload; assignmentId?: string };
  try {
    details = JSON.parse(receipt.details) as typeof details;
  } catch {
    throw new CustomPlanError(
      "The saved plan request could not be verified.",
      "REQUEST_CONFLICT",
      409,
    );
  }
  if (
    receipt.shopId !== payload.shopId ||
    JSON.stringify(details.request) !== JSON.stringify(payload) ||
    typeof details.assignmentId !== "string"
  ) {
    throw new CustomPlanError(
      "This request identifier was already used for a different plan change.",
      "REQUEST_CONFLICT",
      409,
    );
  }
  const assignment = await tx.customPlanAssignment.findFirst({
    where: { id: details.assignmentId, shopId: payload.shopId },
  });
  if (!assignment) {
    throw new CustomPlanError(
      "The saved plan assignment is no longer available.",
      "NOT_FOUND",
      404,
    );
  }
  return assignment;
}

async function auditMutation(
  tx: Prisma.TransactionClient,
  key: string,
  request: ReceiptPayload,
  assignment: CustomPlanAssignment,
  noChange = false,
) {
  await tx.auditLog.create({
    data: {
      id: receiptId(key),
      shopId: request.shopId,
      actor: request.actor,
      action: `custom_plan.${request.operation === "activate" ? "activated" : "revoked"}`,
      details: JSON.stringify({
        request,
        assignmentId: assignment.id,
        planId: assignment.planId,
        name: assignment.name,
        includedImages: assignment.includedImages,
        startsAt: assignment.startsAt.toISOString(),
        endsAt: assignment.endsAt.toISOString(),
        noChange,
        complimentary: true,
      }),
    },
  });
}

async function lockShop(
  tx: Prisma.TransactionClient,
  input: ReturnType<typeof mutationInput>,
) {
  const shop = await tx.shop.findUnique({ where: { id: input.shopId } });
  if (!shop) throw new CustomPlanError("Store not found.", "NOT_FOUND", 404);
  if (
    shop.status === "uninstalled" ||
    !/^gid:\/\/shopify\/Shop\/\d+$/.test(shop.shopifyShopId ?? "")
  ) {
    throw new CustomPlanError(
      "The merchant must have Scene Studio installed before a custom plan can be changed.",
      "NOT_INSTALLED",
      409,
    );
  }
  if (shop.updatedAt.getTime() !== input.expectedUpdatedAt.getTime()) {
    throw new CustomPlanError(
      "The merchant changed after this page was opened. Refresh and try again.",
      "STALE_STATE",
      409,
    );
  }
  const changed = await tx.shop.updateMany({
    where: { id: shop.id, updatedAt: shop.updatedAt, status: shop.status },
    data: {
      updatedAt: new Date(Math.max(Date.now(), shop.updatedAt.getTime() + 1)),
    },
  });
  if (changed.count !== 1) {
    throw new CustomPlanError(
      "The merchant changed while you were saving. Refresh and try again.",
      "STALE_STATE",
      409,
    );
  }
  return shop;
}

async function requireIdle(tx: Prisma.TransactionClient, shopId: string) {
  const [jobs, reservations] = await Promise.all([
    tx.generationJob.count({
      where: { shopId, status: { in: ["queued", "running", "uncertain"] } },
    }),
    tx.usagePeriod.count({ where: { shopId, reserved: { gt: 0 } } }),
  ]);
  if (jobs || reservations) {
    throw new CustomPlanError(
      "Wait for pending image requests to finish and resolve uncertain requests before changing this plan.",
      "IMAGES_PENDING",
      409,
    );
  }
}

export async function listCustomPlans() {
  return db.customPlan.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

export async function getActiveCustomPlanAssignment(
  shopId: string,
  now = new Date(),
): Promise<CustomPlanAssignment | null> {
  const assignment = await db.customPlanAssignment.findFirst({
    where: {
      shopId,
      status: "active",
      startsAt: { lte: now },
      endsAt: { gt: now },
      shop: { status: { not: "uninstalled" }, shopifyShopId: { not: null } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: { shop: { select: { shopifyShopId: true } } },
  });
  if (!assignment) return null;
  const { shop, ...terms } = assignment;
  if (!/^gid:\/\/shopify\/Shop\/\d+$/.test(shop.shopifyShopId ?? ""))
    return null;
  return terms;
}

/** Caller authenticates the operator and requires a same-origin POST. */
export async function createCustomPlan(input: CustomPlanInput, actor: string) {
  const data = {
    name: text(input.name, "Plan name", 1, 80),
    description: text(input.description, "Description", 0, 500),
    includedImages: integer(
      input.includedImages,
      "Included images",
      1,
      100_000,
    ),
    durationDays: integer(input.durationDays, "Duration", 1, 365),
  };
  const validatedActor = actorName(actor);
  return transaction(async (tx) => {
    const plan = await tx.customPlan.create({ data });
    await tx.auditLog.create({
      data: {
        actor: validatedActor,
        action: "custom_plan.created",
        details: JSON.stringify({
          planId: plan.id,
          ...data,
          complimentary: true,
        }),
      },
    });
    return plan;
  });
}

/** Templates are immutable. Archive an old template and create a new one. */
export async function archiveCustomPlan(id: string, actor: string) {
  const planId = text(id, "Plan identifier", 1, 128);
  const validatedActor = actorName(actor);
  return transaction(async (tx) => {
    const plan = await tx.customPlan.findUnique({ where: { id: planId } });
    if (!plan)
      throw new CustomPlanError("Custom plan not found.", "NOT_FOUND", 404);
    if (plan.archivedAt) return plan;
    const now = new Date();
    const updated = await tx.customPlan.updateMany({
      where: { id: planId, archivedAt: null },
      data: { archivedAt: now },
    });
    if (updated.count)
      await tx.auditLog.create({
        data: {
          actor: validatedActor,
          action: "custom_plan.archived",
          details: JSON.stringify({ planId, name: plan.name }),
        },
      });
    return tx.customPlan.findUniqueOrThrow({ where: { id: planId } });
  });
}

export async function getCustomPlanContext(shopId: string) {
  const id = text(shopId, "Store identifier", 1, 128);
  const shop = await db.shop.findUnique({ where: { id } });
  if (!shop) throw new CustomPlanError("Store not found.", "NOT_FOUND", 404);
  const now = new Date();
  const [plans, assignments, currentWindow] = await Promise.all([
    db.customPlan.findMany({
      where: { archivedAt: null },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
    db.customPlanAssignment.findMany({
      where: { shopId: id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    }),
    db.customPlanAssignment.findFirst({
      where: { shopId: id, startsAt: { lte: now }, endsAt: { gt: now } },
      orderBy: [{ startsAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    }),
  ]);
  const active = await db.customPlanAssignment.findFirst({
    where: {
      shopId: id,
      status: "active",
      startsAt: { lte: now },
      endsAt: { gt: now },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const activeAssignment =
    shop.status !== "uninstalled" &&
    shop.shopifyShopId &&
    isActiveCustomPlanAssignment(active, now)
      ? active
      : null;
  const period = currentWindow
    ? await db.usagePeriod.findUnique({
        where: { shopId_start: { shopId: id, start: currentWindow.startsAt } },
      })
    : null;
  const window =
    currentWindow && period?.entitlementSource === CUSTOM_PLAN_SOURCE
      ? {
          startsAt: currentWindow.startsAt,
          endsAt: currentWindow.endsAt,
          periodId: period.id,
          generated: period.succeeded,
          reserved: period.reserved,
        }
      : null;
  return { plans, activeAssignment, assignments, window };
}

/** Local complimentary access only. Shopify contracts and merchant safety limits are unchanged. */
export async function activateCustomPlan(raw: ActivateCustomPlanInput) {
  const input = mutationInput(raw);
  const planId = text(raw.planId, "Plan identifier", 1, 128);
  const request: ReceiptPayload = {
    operation: "activate",
    shopId: input.shopId,
    targetId: planId,
    reason: input.reason,
    actor: input.actor,
  };
  return transaction(async (tx) => {
    const prior = await priorResult(tx, input.requestKey, request);
    if (prior) return prior;
    let shop: Awaited<ReturnType<typeof lockShop>>;
    try {
      shop = await lockShop(tx, input);
    } catch (error) {
      // A duplicate POST can wait behind its own committed Shop lock on PostgreSQL.
      // Re-read its receipt before treating that expected-version mismatch as stale.
      if (error instanceof CustomPlanError && error.code === "STALE_STATE") {
        const committed = await priorResult(tx, input.requestKey, request);
        if (committed) return committed;
      }
      throw error;
    }
    await requireIdle(tx, shop.id);
    const plan = await tx.customPlan.findUnique({ where: { id: planId } });
    if (!plan)
      throw new CustomPlanError("Custom plan not found.", "NOT_FOUND", 404);
    if (plan.archivedAt)
      throw new CustomPlanError(
        "This custom plan is archived. Choose an available plan.",
        "PLAN_ARCHIVED",
        409,
      );
    const planLock = await tx.customPlan.updateMany({
      where: { id: planId, archivedAt: null },
      data: { archivedAt: null },
    });
    if (!planLock.count)
      throw new CustomPlanError(
        "This custom plan was archived. Refresh and choose another plan.",
        "PLAN_ARCHIVED",
        409,
      );
    const now = new Date();
    const active = await tx.customPlanAssignment.findFirst({
      where: {
        shopId: shop.id,
        status: "active",
        startsAt: { lte: now },
        endsAt: { gt: now },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (active?.planId === plan.id) {
      await auditMutation(tx, input.requestKey, request, active, true);
      return active;
    }
    const currentWindow = await tx.customPlanAssignment.findFirst({
      where: { shopId: shop.id, startsAt: { lte: now }, endsAt: { gt: now } },
      orderBy: [{ startsAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    });
    let startsAt: Date, endsAt: Date;
    if (currentWindow) {
      startsAt = currentWindow.startsAt;
      endsAt = currentWindow.endsAt;
      const period = await tx.usagePeriod.findUnique({
        where: { shopId_start: { shopId: shop.id, start: startsAt } },
      });
      if (
        !period ||
        period.entitlementSource !== CUSTOM_PLAN_SOURCE ||
        period.end.getTime() !== endsAt.getTime() ||
        period.estimatedCents !== 0
      ) {
        throw new CustomPlanError(
          "The custom allowance history needs review before this plan can change.",
          "WINDOW_CONFLICT",
          409,
        );
      }
    } else {
      // Never share the unique (shop, start) key with a Shopify billing cycle.
      startsAt = now;
      for (let offset = 0; offset <= 1000; offset++) {
        const startMs = now.getTime() - offset;
        startsAt = new Date(startMs);
        const exists = await tx.usagePeriod.findUnique({
          where: { shopId_start: { shopId: shop.id, start: startsAt } },
          select: { id: true },
        });
        if (!exists && startMs !== shop.periodStart.getTime()) break;
        if (offset === 1000)
          throw new CustomPlanError(
            "A new custom allowance window could not be created. Retry shortly.",
            "WINDOW_CONFLICT",
            409,
          );
      }
      endsAt = new Date(startsAt.getTime() + plan.durationDays * 86_400_000);
      await tx.usagePeriod.create({
        data: {
          shopId: shop.id,
          start: startsAt,
          end: endsAt,
          entitlementSource: CUSTOM_PLAN_SOURCE,
        },
      });
    }
    await tx.customPlanAssignment.updateMany({
      where: { shopId: shop.id, status: "active" },
      data: { status: "replaced", revokedAt: now },
    });
    const assignment = await tx.customPlanAssignment.create({
      data: {
        shopId: shop.id,
        planId: plan.id,
        name: plan.name,
        includedImages: plan.includedImages,
        durationDays: plan.durationDays,
        startsAt,
        endsAt,
        reason: input.reason,
        actor: input.actor,
        requestKey: input.requestKey,
      },
    });
    await auditMutation(tx, input.requestKey, request, assignment);
    return assignment;
  });
}

export async function revokeCustomPlan(raw: RevokeCustomPlanInput) {
  const input = mutationInput(raw);
  const assignmentId = text(raw.assignmentId, "Assignment identifier", 1, 128);
  const request: ReceiptPayload = {
    operation: "revoke",
    shopId: input.shopId,
    targetId: assignmentId,
    reason: input.reason,
    actor: input.actor,
  };
  return transaction(async (tx) => {
    const prior = await priorResult(tx, input.requestKey, request);
    if (prior) return prior;
    let shop: Awaited<ReturnType<typeof lockShop>>;
    try {
      shop = await lockShop(tx, input);
    } catch (error) {
      if (error instanceof CustomPlanError && error.code === "STALE_STATE") {
        const committed = await priorResult(tx, input.requestKey, request);
        if (committed) return committed;
      }
      throw error;
    }
    await requireIdle(tx, shop.id);
    const assignment = await tx.customPlanAssignment.findFirst({
      where: { id: assignmentId, shopId: shop.id },
    });
    if (!assignment)
      throw new CustomPlanError(
        "Custom plan assignment not found for this merchant.",
        "NOT_FOUND",
        404,
      );
    if (assignment.status !== "active") {
      await auditMutation(tx, input.requestKey, request, assignment, true);
      return assignment;
    }
    const revoked = await tx.customPlanAssignment.update({
      where: { id: assignment.id },
      data: {
        status: "revoked",
        revokedAt: new Date(),
        revokeRequestKey: input.requestKey,
      },
    });
    await auditMutation(tx, input.requestKey, request, revoked);
    return revoked;
  });
}
