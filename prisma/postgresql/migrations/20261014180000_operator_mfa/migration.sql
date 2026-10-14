CREATE TABLE "OperatorSecurity" (
    "id" TEXT NOT NULL,
    "authVersion" TEXT NOT NULL DEFAULT 'initial',
    "totpSecretEncrypted" TEXT,
    "enabledAt" TIMESTAMP(3),
    "lastAcceptedCounter" INTEGER NOT NULL DEFAULT -1,
    "pendingSecretEncrypted" TEXT,
    "pendingBindingHash" TEXT,
    "pendingExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OperatorSecurity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OperatorRecoveryCode" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OperatorRecoveryCode_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OperatorRecoveryCode_hash_key" ON "OperatorRecoveryCode"("hash");
CREATE INDEX "OperatorRecoveryCode_ownerId_usedAt_idx" ON "OperatorRecoveryCode"("ownerId", "usedAt");
ALTER TABLE "OperatorRecoveryCode" ADD CONSTRAINT "OperatorRecoveryCode_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "OperatorSecurity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
