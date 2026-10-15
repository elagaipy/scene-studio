import prisma from "../db.server";
import {
  claimGeneration,
  completeGeneration,
  failGeneration,
} from "./core.server";
import { generateImage, ProviderError } from "./image-provider.server";
import {
  cleanupPrivateOrphans,
  deletePrivate,
  savePrivate,
} from "./storage.server";
import { isDemo } from "./config.server";
import { processBillingOutbox } from "./billing-events.server";
import { syncSubscription } from "./billing.server";
import { DEMO_SHOP_DOMAINS } from "../domain/demo";
const staleWorkerMs = 10 * 60_000;
async function removeSource(id: string, sourceKey: string | null) {
  if (!sourceKey) return;
  await deletePrivate(sourceKey);
  await prisma.generationJob.updateMany({
    where: { id, sourceKey },
    data: { sourceKey: null },
  });
}
export async function cleanupExpired() {
  const now = new Date();
  // A custom grant may expire while queued, even for merchant jobs with no photo
  // deadline. Release those reservations without invoking the image provider.
  const expiredCustomJobs = await prisma.generationJob.findMany({
    where: {
      ...(isDemo ? { shop: { domain: { in: [...DEMO_SHOP_DOMAINS] } } } : {}),
      status: "queued",
      period: { entitlementSource: "complimentary" },
      OR: [
        { period: { end: { lte: now } } },
        { customPlanAssignmentId: null },
        { customPlanAssignment: { is: { status: { not: "active" } } } },
        { customPlanAssignment: { is: { endsAt: { lte: now } } } },
      ],
    },
    take: 100,
  });
  for (const job of expiredCustomJobs)
    await failGeneration(
      job.id,
      "Complimentary access ended before generation started.",
      false,
      { status: "queued" },
    );
  // Heartbeats distinguish active work from a crash, which never retries OpenAI.
  const stale = await prisma.generationJob.findMany({
    where: {
      ...(isDemo ? { shop: { domain: { in: [...DEMO_SHOP_DOMAINS] } } } : {}),
      status: "running",
      claimedAt: { lt: new Date(now.getTime() - staleWorkerMs) },
    },
    take: 50,
  });
  for (const job of stale) {
    const current = await failGeneration(
      job.id,
      "Generation interrupted. Provider outcome requires review.",
      true,
      { status: "running", claimedAt: job.claimedAt },
    );
    if (current.status === "uncertain")
      await removeSource(job.id, job.sourceKey);
  }
  const jobs = await prisma.generationJob.findMany({
    where: {
      ...(isDemo ? { shop: { domain: { in: [...DEMO_SHOP_DOMAINS] } } } : {}),
      expiresAt: { lte: now },
      status: { not: "running" },
      OR: [
        { sourceKey: { not: null } },
        { outputKey: { not: null } },
        { status: "queued" },
        { inputJson: { not: "{}" } },
        { prompt: { notIn: ["[expired]", "[deleted]"] } },
      ],
    },
    take: 100,
  });
  for (const job of jobs) {
    if (job.status === "queued") {
      const current = await failGeneration(
        job.id,
        "Preview expired before generation started.",
        false,
        { status: "queued" },
      );
      if (current.status !== "failed") continue;
    }
    if (job.sourceKey) await deletePrivate(job.sourceKey);
    if (job.outputKey) await deletePrivate(job.outputKey);
    await prisma.generationJob.updateMany({
      where: {
        id: job.id,
        expiresAt: { lte: now },
        status: { not: "running" },
      },
      data: {
        sourceKey: null,
        outputKey: null,
        inputJson: "{}",
        prompt: "[expired]",
      },
    });
  }
  const referenced = await prisma.generationJob.findMany({
    where: { OR: [{ sourceKey: { not: null } }, { outputKey: { not: null } }] },
    select: { sourceKey: true, outputKey: true },
  });
  await cleanupPrivateOrphans(
    new Set(
      referenced.flatMap((job) =>
        [job.sourceKey, job.outputKey].filter((key): key is string => !!key),
      ),
    ),
  );
  await prisma.rateLimitBucket.deleteMany({
    where: { windowStart: { lt: new Date(now.getTime() - 24 * 3600000) } },
  });
}
export async function refreshQueuedEntitlements() {
  if (isDemo) return;
  const shops = await prisma.shop.findMany({
    where: {
      status: "active",
      jobs: {
        some: {
          status: "queued",
          customPlanAssignmentId: null,
          period: { entitlementSource: "shopify" },
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
      },
      OR: [
        { subscriptionSyncedAt: null },
        { subscriptionSyncedAt: { lt: new Date(Date.now() - 4 * 60000) } },
      ],
    },
    select: { id: true, domain: true },
    orderBy: { updatedAt: "asc" },
    take: 10,
  });
  for (const shop of shops) {
    try {
      await syncSubscription(shop.id, shop.domain);
    } catch {
      // Failed verification invalidates entitlement. Cleanup still expires photos.
    }
  }
}
export async function workerTick() {
  await refreshQueuedEntitlements();
  const job = await claimGeneration();
  if (job) {
    let outputKey: string | undefined;
    let providerDelivered = false;
    const heartbeat = setInterval(() => {
      void prisma.generationJob
        .updateMany({
          where: { id: job.id, status: "running" },
          data: { claimedAt: new Date() },
        })
        .catch(() => undefined);
    }, 30_000);
    heartbeat.unref();
    try {
      const output = await generateImage(job);
      providerDelivered = true;
      if (job.expiresAt && job.expiresAt <= new Date())
        throw new ProviderError(
          "Preview expired while generating. No image usage was charged.",
          false,
        );
      outputKey = await savePrivate(output.bytes, output.extension);
      const completed = await completeGeneration(job.id, outputKey);
      if (
        completed.status !== "succeeded" ||
        completed.outputKey !== outputKey
      ) {
        await deletePrivate(outputKey);
        outputKey = undefined;
      }
    } catch (error) {
      // A DB transport error after commit must not delete a delivered image or
      // release its reservation. Re-read before reconciling the outcome.
      let succeeded = false;
      if (outputKey) {
        const current = await prisma.generationJob.findUnique({
          where: { id: job.id },
        });
        succeeded =
          current?.status === "succeeded" && current.outputKey === outputKey;
        if (!succeeded) await deletePrivate(outputKey);
      }
      if (!succeeded) {
        const uncertain =
          error instanceof ProviderError ? error.uncertain : providerDelivered;
        await failGeneration(
          job.id,
          error instanceof ProviderError
            ? error.message
            : "Image delivery was interrupted. Support must review the request before retrying.",
          uncertain,
        );
      }
    } finally {
      clearInterval(heartbeat);
      await removeSource(job.id, job.sourceKey);
    }
  }
  if (!isDemo) await processBillingOutbox({ limit: 10 });
  return !!job;
}
