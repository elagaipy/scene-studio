CREATE TABLE "OperatorSecurity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "authVersion" TEXT NOT NULL DEFAULT 'initial',
    "totpSecretEncrypted" TEXT,
    "enabledAt" DATETIME,
    "lastAcceptedCounter" INTEGER NOT NULL DEFAULT -1,
    "pendingSecretEncrypted" TEXT,
    "pendingBindingHash" TEXT,
    "pendingExpiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE TABLE "OperatorRecoveryCode" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "usedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OperatorRecoveryCode_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "OperatorSecurity" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OperatorRecoveryCode_hash_key" ON "OperatorRecoveryCode"("hash");
CREATE INDEX "OperatorRecoveryCode_ownerId_usedAt_idx" ON "OperatorRecoveryCode"("ownerId", "usedAt");
