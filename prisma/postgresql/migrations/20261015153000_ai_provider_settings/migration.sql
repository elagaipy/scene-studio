CREATE TABLE "AIProviderSettings" (
  "id" TEXT NOT NULL DEFAULT 'global',
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "preset" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AIProviderSettings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "AIProviderCredential" (
  "provider" TEXT NOT NULL,
  "keyEncrypted" TEXT,
  "disableEnvFallback" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AIProviderCredential_pkey" PRIMARY KEY ("provider")
);
