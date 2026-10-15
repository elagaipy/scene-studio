import { Prisma, type GenerationJob } from "@prisma/client";
import db from "../db.server";
import { getPlan } from "../domain/plans";
import { DEMO_SHOP_DOMAINS, isDemoShop } from "../domain/demo";
import {
  customPlanDisplay,
  isActiveCustomPlanAssignment,
} from "../domain/custom-plans";

export class AppError extends Error {
  constructor(
    message: string,
    public code: string,
    public status = 400,
  ) {
    super(message);
    this.name = "AppError";
  }
}

const demo = () =>
  process.env.DEMO_MODE === "true" && process.env.NODE_ENV !== "production";
const ticketInclude = {
  messages: { orderBy: { createdAt: "asc" as const } },
  shop: true,
};
const styles = new Set(["quiet", "minimal", "celebration", "everyday"]);
const FIXED_BILLING_MODEL = "fixed_extra_cost_v1";
const LEGACY_BILLING_MODEL = "graduated_images";
// Besides bounding provider work, this bounds complimentary outcomes when an
// extra-image reservation finishes before earlier included reservations.
const MAX_FIXED_RESERVATIONS = 8;

function billingLedgerError(): never {
  throw new AppError(
    "The saved image billing terms require verification before processing can continue.",
    "BILLING_LEDGER_MISMATCH",
    409,
  );
}

function fixedJobTerms(job: GenerationJob) {
  const included = job.includedImagesSnapshot;
  const rate = job.extraImageCentsSnapshot;
  if (
    job.billingModel !== FIXED_BILLING_MODEL ||
    !job.billingPlanKey ||
    included === null ||
    rate === null ||
    !Number.isSafeInteger(included) ||
    included < 0 ||
    !Number.isSafeInteger(rate) ||
    rate < 0 ||
    !Number.isSafeInteger(job.reservedCents) ||
    job.reservedCents < 0 ||
    job.reservedCents > rate
  )
    billingLedgerError();
  return { included, rate };
}

function releaseFixedReservation(estimatedCents: number, job: GenerationJob) {
  fixedJobTerms(job);
  return subtractReservation(estimatedCents, job.reservedCents);
}

function subtractReservation(estimatedCents: number, reservedCents: number) {
  if (
    !Number.isSafeInteger(reservedCents) ||
    reservedCents < 0 ||
    estimatedCents < reservedCents
  )
    billingLedgerError();
  return estimatedCents - reservedCents;
}

// Transactions and compare-and-swap updates protect quotas across requests and
// workers. Retry only database contention, never an image-provider operation.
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
      if (!retryable || attempt >= 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * 2 ** attempt));
    }
  }
}

function cleanText(
  value: string,
  label: string,
  min: number,
  max: number,
): string {
  const text = value?.trim();
  if (!text || text.length < min || text.length > max) {
    throw new AppError(
      `${label} must be ${min}–${max} characters.`,
      "VALIDATION",
    );
  }
  return text;
}
function integer(
  value: number,
  label: string,
  min: number,
  max: number,
): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new AppError(
      `${label} must be a whole number from ${min} to ${max}.`,
      "VALIDATION",
    );
  }
  return value;
}
function estimate(total: number, planKey: string): number {
  const plan = getPlan(planKey);
  return Math.max(0, total - plan.includedImages) * plan.extraImageCents;
}
function contention(): never {
  throw new Prisma.PrismaClientKnownRequestError("Concurrent quota update", {
    code: "P2034",
    clientVersion: Prisma.prismaVersion.client,
  });
}

export async function ensureShop(domain: string, name?: string) {
  const normalized = domain.toLowerCase().trim();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(normalized)) {
    throw new AppError(
      "A valid myshopify.com shop domain is required.",
      "INVALID_SHOP",
    );
  }
  const now = new Date();
  return transaction((tx) =>
    tx.shop.upsert({
      where: { domain: normalized },
      update: name ? { name: cleanText(name, "Store name", 1, 150) } : {},
      create: {
        domain: normalized,
        name: name
          ? cleanText(name, "Store name", 1, 150)
          : normalized.replace(".myshopify.com", ""),
        periodStart: now,
        periodEnd: new Date(now.getTime() + 30 * 86_400_000),
      },
    }),
  );
}

function activeCustomPlanWhere(shopId: string, now = new Date()) {
  return {
    shopId,
    status: "active",
    startsAt: { lte: now },
    endsAt: { gt: now },
  };
}

export async function getMerchantDashboard(shopId: string) {
  const shop = await db.shop.findUnique({ where: { id: shopId } });
  if (!shop) throw new AppError("Store not found.", "NOT_FOUND", 404);
  const assignment = await db.customPlanAssignment.findFirst({
    where: activeCustomPlanWhere(shopId),
    orderBy: { createdAt: "desc" },
  });
  const start = assignment?.startsAt ?? shop.periodStart;
  const end = assignment?.endsAt ?? shop.periodEnd;
  const source = assignment ? ("complimentary" as const) : ("shopify" as const);
  const [period, jobs, tickets, openTickets] = await Promise.all([
    db.usagePeriod.findFirst({
      where: { shopId, start, entitlementSource: source },
    }),
    db.generationJob.findMany({
      where: { shopId },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    db.ticket.findMany({
      where: { shopId },
      include: ticketInclude,
      orderBy: { updatedAt: "desc" },
      take: 50,
    }),
    db.ticket.count({ where: { shopId, status: { not: "resolved" } } }),
  ]);
  const plan = assignment
    ? customPlanDisplay(assignment)
    : getPlan(shop.planKey);
  const extraImages =
    period?.billingModel === FIXED_BILLING_MODEL
      ? await db.usageEvent.count({
          where: { shopId, periodId: period.id, estimatedCents: { gt: 0 } },
        })
      : Math.max(0, (period?.succeeded ?? 0) - plan.includedImages);
  const usage = {
    generated: period?.succeeded ?? 0,
    reserved: period?.reserved ?? 0,
    included: plan.includedImages,
    remaining: Math.max(
      0,
      (assignment
        ? Math.min(shop.imageLimit, assignment.includedImages)
        : shop.imageLimit) -
        (period?.succeeded ?? 0) -
        (period?.reserved ?? 0),
    ),
    estimatedCents: period?.estimatedCents ?? 0,
    budgetCents: shop.budgetCents,
    extraImages,
  };
  return {
    shop,
    access: { source, assignment },
    period: period ?? {
      id: null,
      start,
      end,
      entitlementSource: source,
      succeeded: 0,
      reserved: 0,
      estimatedCents: 0,
    },
    plan,
    jobs,
    tickets,
    usage,
    stats: {
      generated: usage.generated,
      reserved: usage.reserved,
      openTickets,
    },
  };
}

export async function getOperatorDashboard(query?: string) {
  const search = query?.trim().slice(0, 150);
  const now = new Date();
  const [shops, totals, openTickets, tickets, recentJobs] = await Promise.all([
    db.shop.findMany({
      where: search
        ? {
            OR: [
              { domain: { contains: search } },
              { name: { contains: search } },
            ],
          }
        : {},
      include: {
        customPlanAssignments: {
          where: {
            status: "active",
            startsAt: { lte: now },
            endsAt: { gt: now },
          },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
        _count: {
          select: { tickets: { where: { status: { not: "resolved" } } } },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    db.usagePeriod.aggregate({
      _sum: { succeeded: true, reserved: true, estimatedCents: true },
    }),
    db.ticket.count({ where: { status: { not: "resolved" } } }),
    db.ticket.findMany({
      include: ticketInclude,
      orderBy: { updatedAt: "desc" },
      take: 100,
    }),
    db.generationJob.findMany({
      include: { shop: true },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
  ]);
  const [shopCount, activeShops, perShop] = await Promise.all([
    db.shop.count(),
    db.shop.count({ where: { status: "active" } }),
    db.usagePeriod.groupBy({ by: ["shopId"], _sum: { succeeded: true } }),
  ]);
  const generated = new Map(
    perShop.map((period) => [period.shopId, period._sum.succeeded ?? 0]),
  );
  const currentPeriods = shops.length
    ? await db.usagePeriod.findMany({
        where: {
          OR: shops.map((shop) => ({
            shopId: shop.id,
            start: shop.customPlanAssignments[0]?.startsAt ?? shop.periodStart,
            entitlementSource: shop.customPlanAssignments[0]
              ? "complimentary"
              : "shopify",
          })),
        },
      })
    : [];
  return {
    shops: shops.map(({ customPlanAssignments, _count, ...shop }) => ({
      ...shop,
      activeCustomPlanAssignment: customPlanAssignments[0] ?? null,
      currentPeriod:
        currentPeriods.find((period) => period.shopId === shop.id) ?? null,
      totalGenerated: generated.get(shop.id) ?? 0,
      openTickets: _count.tickets,
    })),
    totals: {
      shops: shopCount,
      activeShops,
      generated: totals._sum.succeeded ?? 0,
      reserved: totals._sum.reserved ?? 0,
      estimatedCents: totals._sum.estimatedCents ?? 0,
      openTickets,
    },
    tickets,
    recentJobs,
  };
}

export interface GenerationInput {
  idempotencyKey: string;
  prompt: string;
  style: string;
  inputJson: string;
  sourceKey?: string;
  previewTokenHash?: string;
  expiresAt?: Date;
}

export async function reserveGeneration(
  shopId: string,
  input: GenerationInput,
) {
  const idempotencyKey = cleanText(
    input.idempotencyKey,
    "Request identifier",
    1,
    128,
  );
  const prompt = cleanText(input.prompt, "Prompt", 3, 4_000);
  if (!styles.has(input.style))
    throw new AppError("Choose an available styling preset.", "VALIDATION");
  if (input.inputJson.length > 65_536)
    throw new AppError("Image request is too large.", "VALIDATION");
  try {
    JSON.parse(input.inputJson);
  } catch {
    throw new AppError("Invalid image request data.", "VALIDATION");
  }
  if (
    input.previewTokenHash &&
    !/^[a-f0-9]{64}$/i.test(input.previewTokenHash)
  ) {
    throw new AppError("Invalid preview token hash.", "VALIDATION");
  }
  return transaction(async (tx) => {
    const shop = await tx.shop.findUnique({ where: { id: shopId } });
    if (!shop) throw new AppError("Store not found.", "NOT_FOUND", 404);
    if (demo() && !isDemoShop(shop.domain))
      throw new AppError(
        "Demo generation is available only for the sample stores.",
        "DEMO_SHOP_ONLY",
        403,
      );
    const existing = await tx.generationJob.findUnique({
      where: { shopId_idempotencyKey: { shopId, idempotencyKey } },
    });
    if (existing) {
      if (
        existing.prompt !== prompt ||
        existing.style !== input.style ||
        existing.inputJson !== input.inputJson ||
        existing.sourceKey !== (input.sourceKey ?? null)
      ) {
        throw new AppError(
          "This request identifier was already used for a different image.",
          "IDEMPOTENCY_CONFLICT",
          409,
        );
      }
      return existing;
    }
    if (shop.status !== "active")
      throw new AppError(
        "Image generation is paused for this store.",
        "SHOP_PAUSED",
        403,
      );
    const now = new Date();
    const assignment = await tx.customPlanAssignment.findFirst({
      where: activeCustomPlanWhere(shopId, now),
      orderBy: { createdAt: "desc" },
    });
    if (
      !assignment &&
      shop.billingModel === FIXED_BILLING_MODEL &&
      process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED !== "true"
    )
      throw new AppError(
        "Your subscription must be verified before generating images. Refresh your plan and try again.",
        "SUBSCRIPTION_UNVERIFIED",
        403,
      );
    if (
      !demo() &&
      (!shop.shopifyShopId ||
        (!assignment &&
          (!["active", "trial"].includes(shop.subscriptionStatus) ||
            !shop.subscriptionSyncedAt ||
            now.getTime() - shop.subscriptionSyncedAt.getTime() > 300_000)))
    ) {
      throw new AppError(
        "Your subscription must be verified before generating images. Refresh your plan and try again.",
        "SUBSCRIPTION_UNVERIFIED",
        403,
      );
    }
    const periodStart = assignment?.startsAt ?? shop.periodStart;
    const periodEnd = assignment?.endsAt ?? shop.periodEnd;
    if (periodStart > now || periodEnd <= now)
      throw new AppError(
        "Your billing period must be refreshed.",
        "PERIOD_EXPIRED",
        403,
      );
    const shopLock = await tx.shop.updateMany({
      where: { id: shop.id, updatedAt: shop.updatedAt, status: "active" },
      data: {
        updatedAt: new Date(
          Math.max(now.getTime(), shop.updatedAt.getTime() + 1),
        ),
      },
    });
    if (shopLock.count !== 1) contention();
    if (periodEnd <= new Date())
      throw new AppError(
        "Your access period ended. Refresh your plan.",
        "PERIOD_EXPIRED",
        403,
      );
    const plan = assignment
      ? customPlanDisplay(assignment)
      : getPlan(shop.planKey);
    const entitlementSource = assignment ? "complimentary" : "shopify";
    // Complimentary assignments stay isolated even when the Shopify contract
    // uses fixed-cost accounting. They never create Shopify billing events.
    const billingModel = assignment ? LEGACY_BILLING_MODEL : shop.billingModel;
    if (![LEGACY_BILLING_MODEL, FIXED_BILLING_MODEL].includes(billingModel))
      billingLedgerError();
    const fixed = billingModel === FIXED_BILLING_MODEL;
    const existingPeriod = await tx.usagePeriod.findUnique({
      where: { shopId_start: { shopId, start: periodStart } },
    });
    if (
      existingPeriod &&
      existingPeriod.entitlementSource !== entitlementSource
    )
      throw new AppError(
        "This allowance requires an account review before use.",
        "ENTITLEMENT_CONFLICT",
        409,
      );
    if (existingPeriod && existingPeriod.billingModel !== billingModel) {
      // An empty period can adopt its newly verified contract. Never convert a
      // historical image-count ledger or a live reservation into dollar units.
      if (
        existingPeriod.succeeded !== 0 ||
        existingPeriod.reserved !== 0 ||
        existingPeriod.estimatedCents !== 0 ||
        (await tx.usageEvent.count({ where: { periodId: existingPeriod.id } }))
      )
        billingLedgerError();
    }
    const period = await tx.usagePeriod.upsert({
      where: { shopId_start: { shopId, start: periodStart } },
      create: {
        shopId,
        start: periodStart,
        end: periodEnd,
        entitlementSource,
        billingModel,
      },
      update: { end: periodEnd, billingModel },
    });
    if (fixed && period.reserved >= MAX_FIXED_RESERVATIONS)
      throw new AppError(
        "Your store already has eight images queued or processing. Please wait for an image to finish and try again.",
        "GENERATION_BUSY",
        429,
      );
    const total = period.succeeded + period.reserved;
    if (total >= shop.imageLimit)
      throw new AppError(
        "Your store's image limit has been reached.",
        "IMAGE_LIMIT",
        403,
      );
    if (
      total >= plan.includedImages &&
      (Boolean(assignment) || !shop.overageEnabled || plan.key === "trial")
    ) {
      throw new AppError(
        assignment
          ? "Your complimentary images have been used. Contact support to review your allowance."
          : "Your included images have been used. Enable extra images or change plan.",
        "ALLOWANCE_EXHAUSTED",
        403,
      );
    }
    const reservedCents = fixed
      ? total >= plan.includedImages
        ? plan.extraImageCents
        : 0
      : 0;
    const estimatedCents = assignment
      ? 0
      : fixed
        ? period.estimatedCents + reservedCents
        : estimate(total + 1, plan.key);
    if (estimatedCents > shop.budgetCents)
      throw new AppError(
        "Your extra-image budget has been reached.",
        "BUDGET_LIMIT",
        403,
      );
    const changed = await tx.usagePeriod.updateMany({
      where: {
        id: period.id,
        succeeded: period.succeeded,
        reserved: period.reserved,
        estimatedCents: period.estimatedCents,
      },
      data: { reserved: { increment: 1 }, estimatedCents },
    });
    if (changed.count !== 1) contention();
    return tx.generationJob.create({
      data: {
        shopId,
        periodId: period.id,
        customPlanAssignmentId: assignment?.id ?? null,
        idempotencyKey,
        prompt,
        style: input.style,
        inputJson: input.inputJson,
        sourceKey: input.sourceKey,
        previewTokenHash: input.previewTokenHash,
        expiresAt: input.expiresAt,
        reservedCents: fixed
          ? reservedCents
          : estimatedCents - period.estimatedCents,
        billingModel,
        ...(fixed
          ? {
              billingPlanKey: plan.key,
              includedImagesSnapshot: plan.includedImages,
              extraImageCentsSnapshot: plan.extraImageCents,
            }
          : {}),
      },
    });
  });
}

export async function claimGeneration(): Promise<GenerationJob | null> {
  return transaction(async (tx) => {
    const baseShop = (): Prisma.ShopWhereInput => ({
      status: "active",
      ...(demo()
        ? { domain: { in: [...DEMO_SHOP_DOMAINS] } }
        : { shopifyShopId: { not: null } }),
    });
    const eligibleShop = (
      at: Date,
      assignmentId: string | null,
    ): Prisma.ShopWhereInput => ({
      ...baseShop(),
      ...(!assignmentId &&
      process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED !== "true"
        ? { billingModel: { not: FIXED_BILLING_MODEL } }
        : {}),
      ...(assignmentId
        ? {
            customPlanAssignments: {
              some: {
                id: assignmentId,
                status: "active",
                startsAt: { lte: at },
                endsAt: { gt: at },
              },
            },
          }
        : !demo()
          ? {
              subscriptionStatus: { in: ["active", "trial"] },
              subscriptionSyncedAt: { gte: new Date(at.getTime() - 300_000) },
            }
          : {}),
    });
    const now = new Date();
    const job = await tx.generationJob.findFirst({
      where: {
        status: "queued",
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          {
            OR: [
              {
                customPlanAssignmentId: null,
                period: { entitlementSource: "shopify" },
                shop: eligibleShop(now, null),
              },
              {
                customPlanAssignmentId: { not: null },
                period: { entitlementSource: "complimentary" },
                shop: baseShop(),
                customPlanAssignment: {
                  is: {
                    status: "active",
                    startsAt: { lte: now },
                    endsAt: { gt: now },
                  },
                },
              },
            ],
          },
        ],
        period: { start: { lte: now }, end: { gt: now } },
      },
      orderBy: { createdAt: "asc" },
    });
    if (!job) return null;
    // Assignment mutations, pause changes, and claims serialize on the shop row.
    const shop = await tx.shop.findUniqueOrThrow({ where: { id: job.shopId } });
    const lockAt = new Date();
    const shopLock = await tx.shop.updateMany({
      where: {
        id: job.shopId,
        updatedAt: shop.updatedAt,
        ...eligibleShop(lockAt, job.customPlanAssignmentId),
      },
      data: {
        updatedAt: new Date(
          Math.max(lockAt.getTime(), shop.updatedAt.getTime() + 1),
        ),
      },
    });
    if (shopLock.count !== 1) return null;
    const period = await tx.usagePeriod.findUniqueOrThrow({
      where: { id: job.periodId },
    });
    if (period.billingModel !== job.billingModel) billingLedgerError();
    if (job.billingModel === FIXED_BILLING_MODEL) fixedJobTerms(job);
    if (
      !job.customPlanAssignmentId &&
      (period.start.getTime() !== shop.periodStart.getTime() ||
        period.end.getTime() !== shop.periodEnd.getTime() ||
        job.billingModel !== shop.billingModel)
    ) {
      await release(
        tx,
        job,
        "The Shopify billing cycle or model changed before processing; no image was generated.",
        { status: "queued" },
      );
      return null;
    }
    const claimedAt = new Date();
    const changed = await tx.generationJob.updateMany({
      where: {
        id: job.id,
        status: "queued",
        OR: [{ expiresAt: null }, { expiresAt: { gt: claimedAt } }],
        period: { start: { lte: claimedAt }, end: { gt: claimedAt } },
        ...(job.customPlanAssignmentId
          ? {
              customPlanAssignment: {
                is: {
                  shopId: job.shopId,
                  status: "active",
                  startsAt: { lte: claimedAt },
                  endsAt: { gt: claimedAt },
                },
              },
            }
          : {}),
      },
      data: { status: "running", claimedAt },
    });
    return changed.count === 1
      ? { ...job, status: "running", claimedAt }
      : null;
  });
}

export interface FailureGuard {
  status: string;
  claimedAt?: Date | null;
}
async function release(
  tx: Prisma.TransactionClient,
  job: GenerationJob,
  message: string,
  guard?: FailureGuard,
) {
  const changed = await tx.generationJob.updateMany({
    where: {
      id: job.id,
      status: guard?.status ?? { in: ["queued", "running", "uncertain"] },
      ...(guard && Object.hasOwn(guard, "claimedAt")
        ? { claimedAt: guard.claimedAt }
        : {}),
    },
    data: { status: "failed", failure: message.slice(0, 1_000) },
  });
  if (changed.count !== 1)
    return tx.generationJob.findUniqueOrThrow({ where: { id: job.id } });
  const period = await tx.usagePeriod.findUniqueOrThrow({
    where: { id: job.periodId },
  });
  if (period.billingModel !== job.billingModel) billingLedgerError();
  const shop = await tx.shop.findUniqueOrThrow({ where: { id: job.shopId } });
  const reserved = Math.max(0, period.reserved - 1);
  const periodChanged = await tx.usagePeriod.updateMany({
    where: {
      id: period.id,
      succeeded: period.succeeded,
      reserved: period.reserved,
      estimatedCents: period.estimatedCents,
    },
    data: {
      reserved,
      estimatedCents:
        period.entitlementSource === "complimentary" ||
        job.customPlanAssignmentId
          ? 0
          : job.billingModel === FIXED_BILLING_MODEL
            ? releaseFixedReservation(period.estimatedCents, job)
            : period.start.getTime() !== shop.periodStart.getTime() ||
                period.end.getTime() !== shop.periodEnd.getTime() ||
                job.billingModel !== shop.billingModel
              ? subtractReservation(period.estimatedCents, job.reservedCents)
              : estimate(period.succeeded + reserved, shop.planKey),
    },
  });
  if (periodChanged.count !== 1) contention();
  return tx.generationJob.findUniqueOrThrow({ where: { id: job.id } });
}

// Caller must persist the image privately before invoking this method.
export async function completeGeneration(jobId: string, outputKey: string) {
  cleanText(outputKey, "Output storage key", 1, 500);
  return transaction(async (tx) => {
    const job = await tx.generationJob.findUnique({ where: { id: jobId } });
    if (!job) throw new AppError("Image request not found.", "NOT_FOUND", 404);
    if (job.status !== "running") return job;
    const [shop, period, assignment] = await Promise.all([
      tx.shop.findUniqueOrThrow({ where: { id: job.shopId } }),
      tx.usagePeriod.findUniqueOrThrow({ where: { id: job.periodId } }),
      job.customPlanAssignmentId
        ? tx.customPlanAssignment.findUnique({
            where: { id: job.customPlanAssignmentId },
          })
        : null,
    ]);
    const complimentary = period.entitlementSource === "complimentary";
    if (period.billingModel !== job.billingModel) billingLedgerError();
    const fixed = job.billingModel === FIXED_BILLING_MODEL;
    const frozen = fixed ? fixedJobTerms(job) : null;
    if (
      !complimentary &&
      fixed &&
      (shop.billingModel !== FIXED_BILLING_MODEL ||
        process.env.SHOPIFY_FIXED_USAGE_BILLING_ENABLED !== "true")
    )
      return release(
        tx,
        job,
        "The billing model changed before delivery; output was not counted.",
      );
    if (
      complimentary !== Boolean(job.customPlanAssignmentId) ||
      (complimentary &&
        (!assignment ||
          assignment.shopId !== job.shopId ||
          !isActiveCustomPlanAssignment(assignment, new Date()) ||
          period.start.getTime() !== assignment.startsAt.getTime() ||
          period.end.getTime() !== assignment.endsAt.getTime()))
    )
      return release(
        tx,
        job,
        "Custom access ended or changed before delivery; output was not counted.",
      );
    if (demo() && !isDemoShop(shop.domain))
      throw new AppError(
        "Demo processing cannot complete real store jobs.",
        "DEMO_SHOP_ONLY",
        403,
      );
    if (job.expiresAt && job.expiresAt <= new Date()) {
      return release(
        tx,
        job,
        "The preview expired before delivery; output was not counted.",
        { status: "running" },
      );
    }
    if (
      shop.status !== "active" ||
      (!demo() &&
        (!shop.shopifyShopId ||
          (!complimentary &&
            !["active", "trial"].includes(shop.subscriptionStatus))))
    ) {
      return release(
        tx,
        job,
        "Store or subscription is no longer active; output was not counted.",
      );
    }
    if (
      period.end <= new Date() ||
      (!complimentary &&
        (period.start.getTime() !== shop.periodStart.getTime() ||
          period.end.getTime() !== shop.periodEnd.getTime()))
    ) {
      return release(
        tx,
        job,
        "The billing period ended before the image completed; output was not counted.",
      );
    }
    const shopLock = await tx.shop.updateMany({
      where: {
        id: shop.id,
        updatedAt: shop.updatedAt,
        status: "active",
        subscriptionStatus: shop.subscriptionStatus,
      },
      data: {
        updatedAt: new Date(Math.max(Date.now(), shop.updatedAt.getTime() + 1)),
      },
    });
    if (shopLock.count !== 1) contention();
    // The store lock can wait behind another transaction. Recheck the delivery
    // deadline immediately before the output becomes usage.
    if (job.expiresAt && job.expiresAt <= new Date()) {
      return release(
        tx,
        job,
        "The preview expired before delivery; output was not counted.",
        { status: "running" },
      );
    }
    if (
      period.end <= new Date() ||
      (assignment && !isActiveCustomPlanAssignment(assignment, new Date()))
    )
      return release(
        tx,
        job,
        "The access period ended before delivery; output was not counted.",
        { status: "running" },
      );
    const changed = await tx.generationJob.updateMany({
      where: { id: job.id, status: "running" },
      data: { status: "succeeded", outputKey, failure: null },
    });
    if (changed.count !== 1)
      return tx.generationJob.findUniqueOrThrow({ where: { id: job.id } });
    const plan = getPlan(shop.planKey);
    // A job can cost less than its reservation, never more. This gives a
    // merchant the benefit of an included image when earlier jobs fail or
    // finish out of order; it never reprices a previous successful image.
    const actualCents =
      complimentary || (fixed && shop.subscriptionStatus !== "active")
        ? 0
        : frozen
          ? Math.min(
              job.reservedCents,
              period.succeeded >= frozen.included ? frozen.rate : 0,
            )
          : period.succeeded >= plan.includedImages
            ? plan.extraImageCents
            : 0;
    const reserved = Math.max(0, period.reserved - 1);
    const periodChanged = await tx.usagePeriod.updateMany({
      where: {
        id: period.id,
        succeeded: period.succeeded,
        reserved: period.reserved,
        estimatedCents: period.estimatedCents,
      },
      data: {
        succeeded: { increment: 1 },
        reserved,
        estimatedCents: complimentary
          ? 0
          : fixed
            ? releaseFixedReservation(period.estimatedCents, job) + actualCents
            : estimate(period.succeeded + 1 + reserved, plan.key),
      },
    });
    if (periodChanged.count !== 1) contention();
    const event = await tx.usageEvent.create({
      data: {
        jobId,
        shopId: job.shopId,
        periodId: period.id,
        images: 1,
        estimatedCents: actualCents,
      },
    });
    if (
      !complimentary &&
      (fixed ? actualCents > 0 : plan.key !== "trial") &&
      shop.subscriptionStatus === "active"
    ) {
      await tx.billingOutbox.create({
        data: {
          shopId: shop.id,
          usageEventId: event.id,
          idempotencyKey: fixed ? `extra:${job.id}` : `image:${job.id}`,
          eventHandle: fixed ? "extra_image_cost" : "image_generated",
          value: fixed ? 0 : 1,
          valueDecimal: fixed
            ? `${Math.floor(actualCents / 100)}.${String(actualCents % 100).padStart(2, "0")}`
            : null,
        },
      });
    }
    return tx.generationJob.findUniqueOrThrow({ where: { id: job.id } });
  });
}

export async function failGeneration(
  jobId: string,
  message: string,
  uncertain = false,
  guard?: FailureGuard,
) {
  return transaction(async (tx) => {
    const job = await tx.generationJob.findUnique({ where: { id: jobId } });
    if (!job) throw new AppError("Image request not found.", "NOT_FOUND", 404);
    if (["succeeded", "failed"].includes(job.status)) return job;
    if (
      guard &&
      (job.status !== guard.status ||
        (Object.hasOwn(guard, "claimedAt") &&
          job.claimedAt?.getTime() !== guard.claimedAt?.getTime()))
    )
      return job;
    if (uncertain) {
      // Preserve its reservation until a person or deterministic provider lookup
      // reconciles the outcome. Retrying blindly could incur duplicate cost.
      await tx.generationJob.updateMany({
        where: {
          id: job.id,
          status: guard?.status ?? { in: ["queued", "running"] },
          ...(guard && Object.hasOwn(guard, "claimedAt")
            ? { claimedAt: guard.claimedAt }
            : {}),
        },
        data: { status: "uncertain", failure: message.slice(0, 1_000) },
      });
      return tx.generationJob.findUniqueOrThrow({ where: { id: job.id } });
    }
    return release(tx, job, message, guard);
  });
}

export interface ShopControls {
  imageLimit: number;
  budgetCents: number;
  overageEnabled: boolean;
  widgetEnabled: boolean;
}
export async function updateControls(shopId: string, controls: ShopControls) {
  integer(controls.imageLimit, "Image limit", 0, 1_000_000);
  integer(controls.budgetCents, "Extra-image budget", 0, 10_000_000);
  if (
    typeof controls.overageEnabled !== "boolean" ||
    typeof controls.widgetEnabled !== "boolean"
  )
    throw new AppError("Invalid store controls.", "VALIDATION");
  return transaction(async (tx) => {
    const shop = await tx.shop.findUnique({ where: { id: shopId } });
    if (!shop) throw new AppError("Store not found.", "NOT_FOUND", 404);
    // Serialize budget changes with reservations and subscription refreshes.
    // Read the usage ledger only after winning the same shop-row lock.
    const locked = await tx.shop.updateMany({
      where: { id: shop.id, updatedAt: shop.updatedAt },
      data: {
        updatedAt: new Date(Math.max(Date.now(), shop.updatedAt.getTime() + 1)),
      },
    });
    if (locked.count !== 1) contention();
    const period = await tx.usagePeriod.findUnique({
      where: { shopId_start: { shopId, start: shop.periodStart } },
    });
    if ((period?.estimatedCents ?? 0) > controls.budgetCents) {
      throw new AppError(
        "Budget cannot be lower than images already generated or reserved this period.",
        "BUDGET_TOO_LOW",
      );
    }
    const updated = await tx.shop.update({
      where: { id: shopId },
      data: controls,
    });
    await tx.auditLog.create({
      data: {
        shopId,
        actor: "merchant",
        action: "controls.updated",
        details: JSON.stringify(controls),
      },
    });
    return updated;
  });
}

export async function createTicket(
  shopId: string,
  subject: string,
  body: string,
  priority = "normal",
) {
  const title = cleanText(subject, "Subject", 3, 160);
  const message = cleanText(body, "Message", 3, 8_000);
  if (!["low", "normal", "high"].includes(priority))
    throw new AppError("Choose a valid ticket priority.", "VALIDATION");
  const shop = await db.shop.findUnique({ where: { id: shopId } });
  if (!shop) throw new AppError("Store not found.", "NOT_FOUND", 404);
  return db.ticket.create({
    data: {
      shopId,
      subject: title,
      priority,
      messages: { create: { author: "merchant", body: message } },
    },
    include: ticketInclude,
  });
}
export async function getTicket(shopId: string | null, id: string) {
  const ticket = await db.ticket.findFirst({
    where: { id, ...(shopId ? { shopId } : {}) },
    include: ticketInclude,
  });
  if (!ticket)
    throw new AppError("Support ticket not found.", "NOT_FOUND", 404);
  return ticket;
}
export async function replyTicket(
  shopId: string | null,
  ticketId: string,
  body: string,
  author: string,
) {
  const message = cleanText(body, "Message", 1, 8_000);
  if (
    !["merchant", "operator"].includes(author) ||
    (shopId && author !== "merchant") ||
    (!shopId && author !== "operator")
  )
    throw new AppError("Invalid ticket author.", "FORBIDDEN", 403);
  return transaction(async (tx) => {
    const ticket = await tx.ticket.findFirst({
      where: { id: ticketId, ...(shopId ? { shopId } : {}) },
    });
    if (!ticket)
      throw new AppError("Support ticket not found.", "NOT_FOUND", 404);
    return tx.ticket.update({
      where: { id: ticket.id },
      data: {
        status: author === "operator" ? "waiting" : "open",
        messages: { create: { author, body: message } },
      },
      include: ticketInclude,
    });
  });
}
export async function setTicketStatus(
  shopId: string | null,
  ticketId: string,
  status: string,
) {
  if (!["open", "waiting", "resolved"].includes(status))
    throw new AppError("Invalid ticket status.", "VALIDATION");
  return transaction(async (tx) => {
    const ticket = await tx.ticket.findFirst({
      where: { id: ticketId, ...(shopId ? { shopId } : {}) },
    });
    if (!ticket)
      throw new AppError("Support ticket not found.", "NOT_FOUND", 404);
    return tx.ticket.update({
      where: { id: ticket.id },
      data: { status },
      include: ticketInclude,
    });
  });
}

export async function setShopStatus(
  shopId: string,
  status: string,
  actor: string,
) {
  if (!["active", "paused", "uninstalled"].includes(status))
    throw new AppError("Invalid store status.", "VALIDATION");
  return transaction(async (tx) => {
    const shop = await tx.shop.findUnique({ where: { id: shopId } });
    if (!shop) throw new AppError("Store not found.", "NOT_FOUND", 404);
    if (shop.status === "uninstalled" && status !== "uninstalled")
      throw new AppError(
        "An uninstalled store must reinstall the app.",
        "FORBIDDEN",
        403,
      );
    const updated = await tx.shop.update({
      where: { id: shopId },
      data: {
        status,
        ...(status === "uninstalled"
          ? { widgetEnabled: false, subscriptionStatus: "cancelled" }
          : {}),
      },
    });
    if (status === "uninstalled") {
      const revoked = await tx.customPlanAssignment.updateMany({
        where: { shopId, status: "active" },
        data: { status: "revoked", revokedAt: new Date() },
      });
      if (revoked.count)
        await tx.auditLog.create({
          data: {
            shopId,
            actor: cleanText(actor, "Actor", 1, 150),
            action: "custom_plan.uninstalled",
            details: JSON.stringify({
              reason:
                "App uninstall revoked complimentary access; reinstall requires a new operator activation.",
              revokedAssignments: revoked.count,
            }),
          },
        });
    }
    if (status !== "active") {
      const queued = await tx.generationJob.findMany({
        where: { shopId, status: "queued" },
      });
      for (const job of queued)
        await release(
          tx,
          job,
          "Store was paused or uninstalled before generation started.",
          { status: "queued" },
        );
      await tx.generationJob.updateMany({
        where: { shopId, status: "running" },
        data: {
          status: "uncertain",
          failure:
            "Store stopped while the image provider was running. Manual reconciliation required.",
        },
      });
    }
    await tx.auditLog.create({
      data: {
        shopId,
        actor: cleanText(actor, "Actor", 1, 150),
        action: "shop.status",
        details: JSON.stringify({ before: shop.status, after: status }),
      },
    });
    return updated;
  });
}

export async function purgeShop(domain: string) {
  return transaction(async (tx) => {
    const shop = await tx.shop.findUnique({ where: { domain } });
    if (shop) await tx.shop.delete({ where: { id: shop.id } });
    await tx.session.deleteMany({ where: { shop: domain } });
    await tx.webhookReceipt.deleteMany({ where: { shop: domain } });
    return Boolean(shop);
  });
}
