-- Preserve the historical graduated-image ledger. New contracts explicitly opt
-- into fixed-cost accounting only after canonical Shopify price verification.
ALTER TABLE "Shop" ADD COLUMN "billingModel" TEXT NOT NULL DEFAULT 'graduated_images';
ALTER TABLE "UsagePeriod" ADD COLUMN "billingModel" TEXT NOT NULL DEFAULT 'graduated_images';
ALTER TABLE "GenerationJob" ADD COLUMN "billingModel" TEXT NOT NULL DEFAULT 'graduated_images';
ALTER TABLE "GenerationJob" ADD COLUMN "billingPlanKey" TEXT;
ALTER TABLE "GenerationJob" ADD COLUMN "includedImagesSnapshot" INTEGER;
ALTER TABLE "GenerationJob" ADD COLUMN "extraImageCentsSnapshot" INTEGER;
ALTER TABLE "BillingOutbox" ADD COLUMN "valueDecimal" TEXT;
