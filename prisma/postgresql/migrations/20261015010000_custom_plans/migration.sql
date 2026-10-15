CREATE TABLE "CustomPlan" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "includedImages" INTEGER NOT NULL,
  "durationDays" INTEGER NOT NULL,
  "archivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "CustomPlanAssignment" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "shopId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "includedImages" INTEGER NOT NULL,
  "durationDays" INTEGER NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'active',
  "reason" TEXT NOT NULL,
  "actor" TEXT NOT NULL,
  "requestKey" TEXT NOT NULL,
  "revokeRequestKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "CustomPlanAssignment_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CustomPlanAssignment_planId_fkey" FOREIGN KEY ("planId") REFERENCES "CustomPlan" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
ALTER TABLE "UsagePeriod" ADD COLUMN "entitlementSource" TEXT NOT NULL DEFAULT 'shopify';
ALTER TABLE "GenerationJob" ADD COLUMN "customPlanAssignmentId" TEXT;
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_customPlanAssignmentId_fkey" FOREIGN KEY ("customPlanAssignmentId") REFERENCES "CustomPlanAssignment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "CustomPlan_archivedAt_createdAt_idx" ON "CustomPlan"("archivedAt", "createdAt");
CREATE UNIQUE INDEX "CustomPlanAssignment_requestKey_key" ON "CustomPlanAssignment"("requestKey");
CREATE UNIQUE INDEX "CustomPlanAssignment_revokeRequestKey_key" ON "CustomPlanAssignment"("revokeRequestKey");
CREATE INDEX "CustomPlanAssignment_shopId_status_endsAt_idx" ON "CustomPlanAssignment"("shopId", "status", "endsAt");
CREATE INDEX "CustomPlanAssignment_shopId_startsAt_idx" ON "CustomPlanAssignment"("shopId", "startsAt");
CREATE INDEX "GenerationJob_customPlanAssignmentId_idx" ON "GenerationJob"("customPlanAssignmentId");
