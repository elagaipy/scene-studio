import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { Prisma, type OperatorSecurity } from "@prisma/client";
import prisma from "../db.server";
import { encodeBase32, matchingTotpCounter } from "../domain/operator-totp";
import { requiredEnv } from "./config.server";

const ownerId = "owner";
const enrollmentLifetimeMs = 10 * 60_000;
const recoveryCount = 10;
type Transaction = Prisma.TransactionClient;
type ErrorCode =
  | "INVALID_CODE"
  | "STALE_STATE"
  | "ENROLLMENT_EXPIRED"
  | "ALREADY_ENABLED"
  | "NOT_ENABLED"
  | "CONFIGURATION";

export class OperatorMfaError extends Error {
  constructor(public readonly code: ErrorCode) {
    const messages: Record<ErrorCode, string> = {
      INVALID_CODE:
        "That code is invalid or has already been used. Try a new code.",
      STALE_STATE:
        "Your security settings changed. Reload the page and try again.",
      ENROLLMENT_EXPIRED:
        "This setup expired or was replaced. Start authenticator setup again.",
      ALREADY_ENABLED: "An authenticator is already enabled.",
      NOT_ENABLED: "An authenticator is not enabled.",
      CONFIGURATION:
        "Authenticator verification is unavailable. Please try again later.",
    };
    super(messages[code]);
    this.name = "OperatorMfaError";
  }
}

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const currentTime = () => new Date(Date.now());

function encryptionKey() {
  const secret = requiredEnv("OPERATOR_SESSION_SECRET");
  if (Buffer.byteLength(secret) < 32)
    throw new OperatorMfaError("CONFIGURATION");
  return Buffer.from(
    hkdfSync(
      "sha256",
      secret,
      "scene-studio/operator-mfa/v1",
      "owner-secret-encryption",
      32,
    ),
  );
}

function encryptSecret(secret: string, purpose: "active" | "pending") {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(`scene-studio:mfa:v1:${ownerId}:${purpose}`));
  const ciphertext = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

function decryptSecret(value: string, purpose: "active" | "pending") {
  try {
    const parts = value.split(".");
    if (
      parts.length !== 4 ||
      parts[0] !== "v1" ||
      !parts.slice(1).every((part) => /^[A-Za-z0-9_-]+$/.test(part))
    )
      throw new Error("invalid ciphertext");
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    if (iv.length !== 12 || tag.length !== 16)
      throw new Error("invalid ciphertext");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
    decipher.setAAD(Buffer.from(`scene-studio:mfa:v1:${ownerId}:${purpose}`));
    decipher.setAuthTag(tag);
    const secret = Buffer.concat([
      decipher.update(Buffer.from(parts[3], "base64url")),
      decipher.final(),
    ]).toString("utf8");
    if (!/^[A-Z2-7]{32}$/.test(secret)) throw new Error("invalid secret");
    return secret;
  } catch {
    // Do not expose ciphertext, key material, or cryptographic error details.
    throw new OperatorMfaError("CONFIGURATION");
  }
}

function assertState(state: OperatorSecurity) {
  if (
    !state.authVersion ||
    Boolean(state.enabledAt) !== Boolean(state.totpSecretEncrypted)
  )
    throw new OperatorMfaError("CONFIGURATION");
}

async function ensureState() {
  const state = await prisma.operatorSecurity.upsert({
    where: { id: ownerId },
    create: { id: ownerId, authVersion: "initial" },
    update: {},
  });
  assertState(state);
  return state;
}

function assertVersion(state: OperatorSecurity, expectedVersion: string) {
  assertState(state);
  if (state.authVersion !== expectedVersion)
    throw new OperatorMfaError("STALE_STATE");
}

function enrollmentHash(bindingToken: string, sessionBinding: string) {
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(bindingToken) ||
    sessionBinding.length < 32 ||
    sessionBinding.length > 256
  )
    throw new OperatorMfaError("ENROLLMENT_EXPIRED");
  return hash(`scene-studio:mfa:enrollment:${sessionBinding}:${bindingToken}`);
}

function newRecoveryCodes() {
  return Array.from({ length: recoveryCount }, () => {
    // 160 bits per code. Only a purpose-bound hash is persisted.
    const code = encodeBase32(randomBytes(20));
    return code.match(/.{1,4}/g)!.join("-");
  });
}

function normalizedRecovery(code: string) {
  if (code.length > 80) return null;
  const normalized = code.trim().toUpperCase().replace(/[\s-]/g, "");
  return /^[A-Z2-7]{32}$/.test(normalized) ? normalized : null;
}

const recoveryHash = (code: string) =>
  hash(`scene-studio:mfa:recovery:${ownerId}:${code}`);

async function writeRecoveryCodes(tx: Transaction, codes: string[]) {
  await tx.operatorRecoveryCode.deleteMany({ where: { ownerId } });
  await tx.operatorRecoveryCode.createMany({
    data: codes.map((code) => ({
      ownerId,
      hash: recoveryHash(normalizedRecovery(code)!),
    })),
  });
}

// SQLite and PostgreSQL can abort a transaction on concurrent writes. Retrying
// re-reads authVersion and consumption state, never reuses a stale decision.
async function transaction<T>(
  operation: (tx: Transaction) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(operation);
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        !["P2034", "P1008", "P2028"].includes(error.code) ||
        attempt >= 2
      )
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
    }
  }
}

export async function getOperatorMfaStatus() {
  const state = await ensureState();
  return {
    enabled: Boolean(state.enabledAt),
    enabledAt: state.enabledAt,
    authVersion: state.authVersion,
    recoveryCodesRemaining: await prisma.operatorRecoveryCode.count({
      where: { ownerId, usedAt: null },
    }),
    enrollmentExpiresAt:
      state.pendingExpiresAt && state.pendingExpiresAt.getTime() > Date.now()
        ? state.pendingExpiresAt
        : null,
  };
}

export async function beginOperatorMfaEnrollment(input: {
  sessionBinding: string;
  expectedVersion: string;
}) {
  const state = await ensureState();
  assertVersion(state, input.expectedVersion);
  if (state.enabledAt) throw new OperatorMfaError("ALREADY_ENABLED");
  const bindingToken = randomBytes(32).toString("base64url");
  const bindingHash = enrollmentHash(bindingToken, input.sessionBinding);
  const secret = encodeBase32(randomBytes(20));
  const expiresAt = new Date(Date.now() + enrollmentLifetimeMs);
  const updated = await prisma.operatorSecurity.updateMany({
    where: {
      id: ownerId,
      authVersion: input.expectedVersion,
      enabledAt: null,
      totpSecretEncrypted: null,
    },
    data: {
      pendingSecretEncrypted: encryptSecret(secret, "pending"),
      pendingBindingHash: bindingHash,
      pendingExpiresAt: expiresAt,
    },
  });
  if (updated.count !== 1) throw new OperatorMfaError("STALE_STATE");
  const params = new URLSearchParams({
    secret,
    issuer: "Scene Studio",
    algorithm: "SHA1",
    digits: "6",
    period: "30",
  });
  return {
    secret,
    otpauthUri: `otpauth://totp/${encodeURIComponent("Scene Studio:Owner")}?${params.toString()}`,
    bindingToken,
    expiresAt,
  };
}

export async function confirmOperatorMfaEnrollment(input: {
  sessionBinding: string;
  bindingToken: string;
  code: string;
  expectedVersion: string;
}) {
  const bindingHash = enrollmentHash(input.bindingToken, input.sessionBinding);
  const codes = newRecoveryCodes();
  const authVersion = randomUUID();
  await transaction(async (tx) => {
    const state = await tx.operatorSecurity.findUniqueOrThrow({
      where: { id: ownerId },
    });
    assertVersion(state, input.expectedVersion);
    if (state.enabledAt) throw new OperatorMfaError("ALREADY_ENABLED");
    if (
      !state.pendingSecretEncrypted ||
      state.pendingBindingHash !== bindingHash ||
      !state.pendingExpiresAt ||
      state.pendingExpiresAt.getTime() <= Date.now()
    )
      throw new OperatorMfaError("ENROLLMENT_EXPIRED");
    const secret = decryptSecret(state.pendingSecretEncrypted, "pending");
    const counter = matchingTotpCounter(secret, input.code.trim(), Date.now());
    if (counter === null) throw new OperatorMfaError("INVALID_CODE");
    const updated = await tx.operatorSecurity.updateMany({
      where: {
        id: ownerId,
        authVersion: input.expectedVersion,
        enabledAt: null,
        pendingSecretEncrypted: state.pendingSecretEncrypted,
        pendingBindingHash: bindingHash,
        pendingExpiresAt: { gt: currentTime() },
      },
      data: {
        authVersion,
        enabledAt: currentTime(),
        totpSecretEncrypted: encryptSecret(secret, "active"),
        lastAcceptedCounter: counter,
        pendingSecretEncrypted: null,
        pendingBindingHash: null,
        pendingExpiresAt: null,
      },
    });
    if (updated.count !== 1) throw new OperatorMfaError("ENROLLMENT_EXPIRED");
    await writeRecoveryCodes(tx, codes);
    await tx.auditLog.create({
      data: {
        actor: "owner",
        action: "operator.mfa.enabled",
        details: "Authenticator enabled; existing sessions invalidated.",
      },
    });
  });
  return { authVersion, recoveryCodes: codes };
}

async function consumeFactor(
  tx: Transaction,
  code: string,
  expectedVersion: string,
) {
  const state = await tx.operatorSecurity.findUnique({
    where: { id: ownerId },
  });
  if (!state) return null;
  assertState(state);
  if (
    state.authVersion !== expectedVersion ||
    !state.enabledAt ||
    !state.totpSecretEncrypted ||
    code.length > 80
  )
    return null;
  const secret = decryptSecret(state.totpSecretEncrypted, "active");
  const recovery = normalizedRecovery(code);
  const counter = recovery
    ? null
    : matchingTotpCounter(secret, code.trim(), Date.now());
  if (!recovery && (counter === null || counter <= state.lastAcceptedCounter))
    return null;
  // This CAS also locks the owner row before recovery-code consumption/rotation,
  // so changes to authVersion cannot race a successful verification.
  const claimed = await tx.operatorSecurity.updateMany({
    where: {
      id: ownerId,
      authVersion: expectedVersion,
      enabledAt: { not: null },
      totpSecretEncrypted: state.totpSecretEncrypted,
      lastAcceptedCounter: state.lastAcceptedCounter,
    },
    data: {
      lastAcceptedCounter: counter ?? state.lastAcceptedCounter,
      updatedAt: currentTime(),
    },
  });
  if (claimed.count !== 1) return null;
  if (recovery) {
    const used = await tx.operatorRecoveryCode.updateMany({
      where: { ownerId, hash: recoveryHash(recovery), usedAt: null },
      data: { usedAt: currentTime() },
    });
    if (used.count !== 1) return null;
    await tx.auditLog.create({
      data: {
        actor: "owner",
        action: "operator.mfa.recovery_used",
        details: "A single-use recovery code was consumed.",
      },
    });
  }
  return { authVersion: state.authVersion, usedRecovery: Boolean(recovery) };
}

export async function verifyOperatorSecondFactor(
  code: string,
  expectedVersion: string,
) {
  return transaction((tx) => consumeFactor(tx, code, expectedVersion));
}

export async function rotateOperatorRecoveryCodes(input: {
  code: string;
  expectedVersion: string;
}) {
  const authVersion = randomUUID();
  const codes = newRecoveryCodes();
  await transaction(async (tx) => {
    const verified = await consumeFactor(tx, input.code, input.expectedVersion);
    if (!verified) throw new OperatorMfaError("INVALID_CODE");
    const updated = await tx.operatorSecurity.updateMany({
      where: {
        id: ownerId,
        authVersion: input.expectedVersion,
        enabledAt: { not: null },
      },
      data: { authVersion },
    });
    if (updated.count !== 1) throw new OperatorMfaError("STALE_STATE");
    await writeRecoveryCodes(tx, codes);
    await tx.auditLog.create({
      data: {
        actor: "owner",
        action: "operator.mfa.recovery_rotated",
        details: "Recovery codes replaced; existing sessions invalidated.",
      },
    });
  });
  return { authVersion, recoveryCodes: codes };
}

export async function disableOperatorMfa(input: {
  code: string;
  expectedVersion: string;
}) {
  const authVersion = randomUUID();
  await transaction(async (tx) => {
    const verified = await consumeFactor(tx, input.code, input.expectedVersion);
    if (!verified) throw new OperatorMfaError("INVALID_CODE");
    const updated = await tx.operatorSecurity.updateMany({
      where: {
        id: ownerId,
        authVersion: input.expectedVersion,
        enabledAt: { not: null },
      },
      data: {
        authVersion,
        enabledAt: null,
        totpSecretEncrypted: null,
        lastAcceptedCounter: -1,
        pendingSecretEncrypted: null,
        pendingBindingHash: null,
        pendingExpiresAt: null,
      },
    });
    if (updated.count !== 1) throw new OperatorMfaError("STALE_STATE");
    await tx.operatorRecoveryCode.deleteMany({ where: { ownerId } });
    await tx.auditLog.create({
      data: {
        actor: "owner",
        action: "operator.mfa.disabled",
        details: "Authenticator disabled; existing sessions invalidated.",
      },
    });
  });
  return { authVersion };
}
