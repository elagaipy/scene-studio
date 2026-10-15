CREATE TABLE "AIProviderSettings" (
  "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'global',
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "preset" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE TABLE "AIProviderCredential" (
  "provider" TEXT NOT NULL PRIMARY KEY,
  "keyEncrypted" TEXT,
  "disableEnvFallback" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" DATETIME NOT NULL
);
