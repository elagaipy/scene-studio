import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import {
  decodeBase32,
  encodeBase32,
  hotp,
  matchingTotpCounter,
  totpCounter,
} from "../app/domain/operator-totp";

const sessionSecret = "fixture-mfa-session-secret-at-least-32-characters";
const sessionBinding =
  "fixture-operator-session-binding-at-least-32-characters";
const epoch = Math.floor(1_760_000_000_000 / 30_000) * 30_000;
let timeMs = epoch;
let temporary: string;
let db: (typeof import("../app/db.server"))["default"];
let mfa: typeof import("../app/services/operator-mfa.server");

before(async () => {
  temporary = await mkdtemp(join(tmpdir(), "scene-operator-mfa-"));
  const database = join(temporary, "test.sqlite");
  await writeFile(database, "");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  process.env.NODE_ENV = "test";
  process.env.DEMO_MODE = "false";
  process.env.OPERATOR_SESSION_SECRET = sessionSecret;
  const result = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: process.env, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  db = (await import("../app/db.server")).default;
  mfa = await import("../app/services/operator-mfa.server");
});

beforeEach(async () => {
  await db.operatorSecurity.deleteMany();
  await db.auditLog.deleteMany();
  process.env.OPERATOR_SESSION_SECRET = sessionSecret;
  timeMs = epoch;
  mock.method(Date, "now", () => timeMs);
});

afterEach(() => mock.restoreAll());

after(async () => {
  await db?.$disconnect();
  if (temporary) {
    assert.equal(dirname(resolve(temporary)), resolve(tmpdir()));
    assert.ok(basename(temporary).startsWith("scene-operator-mfa-"));
    await rm(temporary, { recursive: true, force: true });
  }
});

const codeFor = (secret: string) => hotp(secret, totpCounter(timeMs));
const errorCode = (expected: string) => (error: unknown) =>
  error instanceof mfa.OperatorMfaError && error.code === expected;

async function enroll() {
  const status = await mfa.getOperatorMfaStatus();
  const setup = await mfa.beginOperatorMfaEnrollment({
    sessionBinding,
    expectedVersion: status.authVersion,
  });
  const confirmed = await mfa.confirmOperatorMfaEnrollment({
    sessionBinding,
    bindingToken: setup.bindingToken,
    code: codeFor(setup.secret),
    expectedVersion: status.authVersion,
  });
  return { ...setup, ...confirmed };
}

test("HOTP and TOTP match published RFC 4226 and RFC 6238 SHA1 vectors", () => {
  const raw = Buffer.from("12345678901234567890");
  const secret = encodeBase32(raw);
  assert.deepEqual(decodeBase32(secret), raw);
  const hotpVectors = [
    "755224",
    "287082",
    "359152",
    "969429",
    "338314",
    "254676",
    "287922",
    "162583",
    "399871",
    "520489",
  ];
  hotpVectors.forEach((expected, counter) =>
    assert.equal(hotp(secret, counter), expected),
  );
  const totpVectors: Array<[number, string]> = [
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ];
  totpVectors.forEach(([seconds, expected]) =>
    assert.equal(hotp(secret, totpCounter(seconds * 1000), 8), expected),
  );
  assert.throws(() => decodeBase32("not-valid-base32"));
  assert.throws(() => hotp(secret, -1));
  assert.equal(matchingTotpCounter(secret, "1234567", epoch), null);
  assert.equal(matchingTotpCounter(secret, "12345x", epoch), null);
});

test("initial status preserves existing sessions; pending enrollment is encrypted, bound, and not enabled", async () => {
  const initial = await mfa.getOperatorMfaStatus();
  assert.equal(initial.authVersion, "initial");
  assert.equal(initial.enabled, false);
  const setup = await mfa.beginOperatorMfaEnrollment({
    sessionBinding,
    expectedVersion: initial.authVersion,
  });
  const state = await db.operatorSecurity.findUniqueOrThrow({
    where: { id: "owner" },
  });
  assert.equal(state.authVersion, "initial");
  assert.equal(state.enabledAt, null);
  assert.equal(state.totpSecretEncrypted, null);
  assert.match(state.pendingSecretEncrypted!, /^v1\./);
  assert.ok(!JSON.stringify(state).includes(setup.secret));
  assert.ok(!JSON.stringify(state).includes(setup.bindingToken));
  assert.equal(setup.expiresAt.getTime(), epoch + 600_000);
  const uri = new URL(setup.otpauthUri);
  assert.equal(uri.protocol, "otpauth:");
  assert.equal(uri.searchParams.get("secret"), setup.secret);
  assert.equal(uri.searchParams.get("issuer"), "Scene Studio");
  assert.equal(uri.searchParams.get("digits"), "6");
  assert.equal(uri.searchParams.get("period"), "30");
  assert.equal(
    await mfa.verifyOperatorSecondFactor(
      codeFor(setup.secret),
      initial.authVersion,
    ),
    null,
  );
});

test("wrong, cross-session, expired, replaced, and stale enrollment cannot activate MFA", async () => {
  const first = await mfa.beginOperatorMfaEnrollment({
    sessionBinding,
    expectedVersion: "initial",
  });
  const confirmation = {
    sessionBinding,
    bindingToken: first.bindingToken,
    code: codeFor(first.secret),
    expectedVersion: "initial",
  };
  await assert.rejects(
    mfa.confirmOperatorMfaEnrollment({ ...confirmation, code: "invalid" }),
    errorCode("INVALID_CODE"),
  );
  await assert.rejects(
    mfa.confirmOperatorMfaEnrollment({
      ...confirmation,
      sessionBinding: `${sessionBinding}-other`,
    }),
    errorCode("ENROLLMENT_EXPIRED"),
  );
  await assert.rejects(
    mfa.confirmOperatorMfaEnrollment({
      ...confirmation,
      bindingToken: "x".repeat(43),
    }),
    errorCode("ENROLLMENT_EXPIRED"),
  );
  await assert.rejects(
    mfa.confirmOperatorMfaEnrollment({
      ...confirmation,
      expectedVersion: "outdated",
    }),
    errorCode("STALE_STATE"),
  );
  const second = await mfa.beginOperatorMfaEnrollment({
    sessionBinding,
    expectedVersion: "initial",
  });
  await assert.rejects(
    mfa.confirmOperatorMfaEnrollment(confirmation),
    errorCode("ENROLLMENT_EXPIRED"),
  );
  timeMs += 600_000;
  await assert.rejects(
    mfa.confirmOperatorMfaEnrollment({
      ...confirmation,
      bindingToken: second.bindingToken,
      code: codeFor(second.secret),
    }),
    errorCode("ENROLLMENT_EXPIRED"),
  );
  const status = await mfa.getOperatorMfaStatus();
  assert.equal(status.enabled, false);
  assert.equal(status.authVersion, "initial");
  assert.equal(status.enrollmentExpiresAt, null);
  assert.equal(await db.operatorRecoveryCode.count(), 0);
});

test("confirmation changes auth version, encrypts the active secret and returns recovery codes only once", async () => {
  const enrolled = await enroll();
  const status = await mfa.getOperatorMfaStatus();
  assert.equal(status.enabled, true);
  assert.notEqual(status.authVersion, "initial");
  assert.equal(status.authVersion, enrolled.authVersion);
  assert.equal(status.enrollmentExpiresAt, null);
  assert.equal(status.recoveryCodesRemaining, 10);
  assert.equal(new Set(enrolled.recoveryCodes).size, 10);
  const state = await db.operatorSecurity.findUniqueOrThrow({
    where: { id: "owner" },
  });
  const serialized = JSON.stringify({
    state,
    recovery: await db.operatorRecoveryCode.findMany(),
    audit: await db.auditLog.findMany(),
  });
  assert.ok(!serialized.includes(enrolled.secret));
  enrolled.recoveryCodes.forEach((code) => {
    assert.match(code, /^(?:[A-Z2-7]{4}-){7}[A-Z2-7]{4}$/);
    assert.ok(!serialized.includes(code));
    assert.ok(!serialized.includes(code.replaceAll("-", "")));
  });
  assert.equal(state.pendingSecretEncrypted, null);
  assert.equal(state.pendingBindingHash, null);
  assert.equal(
    await mfa.verifyOperatorSecondFactor(
      codeFor(enrolled.secret),
      enrolled.authVersion,
    ),
    null,
    "Enrollment code cannot be reused for login",
  );
  await assert.rejects(
    mfa.beginOperatorMfaEnrollment({
      sessionBinding,
      expectedVersion: enrolled.authVersion,
    }),
    errorCode("ALREADY_ENABLED"),
  );
  await assert.rejects(
    mfa.confirmOperatorMfaEnrollment({
      sessionBinding,
      bindingToken: enrolled.bindingToken,
      code: codeFor(enrolled.secret),
      expectedVersion: "initial",
    }),
    errorCode("STALE_STATE"),
  );
});

test("concurrent confirmation activates once and does not overwrite recovery codes", async () => {
  const setup = await mfa.beginOperatorMfaEnrollment({
    sessionBinding,
    expectedVersion: "initial",
  });
  const input = {
    sessionBinding,
    bindingToken: setup.bindingToken,
    code: codeFor(setup.secret),
    expectedVersion: "initial",
  };
  const results = await Promise.allSettled([
    mfa.confirmOperatorMfaEnrollment(input),
    mfa.confirmOperatorMfaEnrollment(input),
  ]);
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(await db.operatorRecoveryCode.count(), 10);
  assert.equal(
    await db.auditLog.count({ where: { action: "operator.mfa.enabled" } }),
    1,
  );
});

test("TOTP verifies within one time step, rejects replay, stale versions, and concurrent reuse", async () => {
  const enrolled = await enroll();
  timeMs += 30_000;
  const code = codeFor(enrolled.secret);
  assert.equal(await mfa.verifyOperatorSecondFactor(code, "initial"), null);
  const results = await Promise.all(
    Array.from({ length: 4 }, () =>
      mfa.verifyOperatorSecondFactor(code, enrolled.authVersion),
    ),
  );
  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(results.find(Boolean), {
    authVersion: enrolled.authVersion,
    usedRecovery: false,
  });
  assert.equal(
    await mfa.verifyOperatorSecondFactor(code, enrolled.authVersion),
    null,
  );
  assert.equal(
    await mfa.verifyOperatorSecondFactor(
      hotp(enrolled.secret, totpCounter(timeMs) + 2),
      enrolled.authVersion,
    ),
    null,
  );
  const future = hotp(enrolled.secret, totpCounter(timeMs) + 1);
  assert.ok(await mfa.verifyOperatorSecondFactor(future, enrolled.authVersion));
  timeMs += 30_000;
  assert.equal(
    await mfa.verifyOperatorSecondFactor(future, enrolled.authVersion),
    null,
  );
});

test("recovery codes are consumed atomically and accept human-friendly spacing without reuse", async () => {
  const enrolled = await enroll();
  const code = enrolled.recoveryCodes[0].toLowerCase().replaceAll("-", " ");
  const results = await Promise.all(
    Array.from({ length: 4 }, () =>
      mfa.verifyOperatorSecondFactor(code, enrolled.authVersion),
    ),
  );
  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(results.find(Boolean), {
    authVersion: enrolled.authVersion,
    usedRecovery: true,
  });
  assert.equal((await mfa.getOperatorMfaStatus()).recoveryCodesRemaining, 9);
  assert.equal(
    await mfa.verifyOperatorSecondFactor(
      enrolled.recoveryCodes[0],
      enrolled.authVersion,
    ),
    null,
  );
  assert.equal(
    await db.auditLog.count({
      where: { action: "operator.mfa.recovery_used" },
    }),
    1,
  );
});

test("recovery rotation and disable require fresh factors and invalidate previous sessions and codes", async () => {
  const enrolled = await enroll();
  await assert.rejects(
    mfa.rotateOperatorRecoveryCodes({
      code: "invalid",
      expectedVersion: enrolled.authVersion,
    }),
    errorCode("INVALID_CODE"),
  );
  assert.equal(
    (await mfa.getOperatorMfaStatus()).authVersion,
    enrolled.authVersion,
  );
  const rotated = await mfa.rotateOperatorRecoveryCodes({
    code: enrolled.recoveryCodes[0],
    expectedVersion: enrolled.authVersion,
  });
  assert.notEqual(rotated.authVersion, enrolled.authVersion);
  assert.equal((await mfa.getOperatorMfaStatus()).recoveryCodesRemaining, 10);
  assert.equal(
    await mfa.verifyOperatorSecondFactor(
      enrolled.recoveryCodes[1],
      rotated.authVersion,
    ),
    null,
  );
  assert.equal(
    await mfa.verifyOperatorSecondFactor(
      rotated.recoveryCodes[0],
      enrolled.authVersion,
    ),
    null,
  );
  await assert.rejects(
    mfa.disableOperatorMfa({
      code: "invalid",
      expectedVersion: rotated.authVersion,
    }),
    errorCode("INVALID_CODE"),
  );
  assert.equal((await mfa.getOperatorMfaStatus()).enabled, true);
  const disabled = await mfa.disableOperatorMfa({
    code: rotated.recoveryCodes[0],
    expectedVersion: rotated.authVersion,
  });
  assert.notEqual(disabled.authVersion, rotated.authVersion);
  assert.notEqual(disabled.authVersion, "initial");
  const status = await mfa.getOperatorMfaStatus();
  assert.equal(status.enabled, false);
  assert.equal(status.recoveryCodesRemaining, 0);
  assert.equal(status.authVersion, disabled.authVersion);
  const state = await db.operatorSecurity.findUniqueOrThrow({
    where: { id: "owner" },
  });
  assert.equal(state.totpSecretEncrypted, null);
  assert.equal(state.lastAcceptedCounter, -1);
  assert.equal(
    await mfa.verifyOperatorSecondFactor(
      rotated.recoveryCodes[1],
      rotated.authVersion,
    ),
    null,
  );
});

test("ciphertext tampering, wrong encryption key, and mismatched active state fail closed", async () => {
  const setup = await mfa.beginOperatorMfaEnrollment({
    sessionBinding,
    expectedVersion: "initial",
  });
  const pending = await db.operatorSecurity.findUniqueOrThrow({
    where: { id: "owner" },
  });
  const confirmed = await mfa.confirmOperatorMfaEnrollment({
    sessionBinding,
    bindingToken: setup.bindingToken,
    code: codeFor(setup.secret),
    expectedVersion: "initial",
  });
  const state = await db.operatorSecurity.findUniqueOrThrow({
    where: { id: "owner" },
  });
  timeMs += 30_000;
  process.env.OPERATOR_SESSION_SECRET =
    "different-fixture-secret-at-least-32-characters";
  await assert.rejects(
    mfa.verifyOperatorSecondFactor(
      codeFor(setup.secret),
      confirmed.authVersion,
    ),
    errorCode("CONFIGURATION"),
  );
  await assert.rejects(
    mfa.verifyOperatorSecondFactor(
      confirmed.recoveryCodes[0],
      confirmed.authVersion,
    ),
    errorCode("CONFIGURATION"),
  );
  process.env.OPERATOR_SESSION_SECRET = sessionSecret;
  await db.operatorSecurity.update({
    where: { id: "owner" },
    data: { totpSecretEncrypted: pending.pendingSecretEncrypted },
  });
  await assert.rejects(
    mfa.verifyOperatorSecondFactor(
      codeFor(setup.secret),
      confirmed.authVersion,
    ),
    errorCode("CONFIGURATION"),
  );
  await db.operatorSecurity.update({
    where: { id: "owner" },
    data: { totpSecretEncrypted: `${state.totpSecretEncrypted}corrupt` },
  });
  await assert.rejects(
    mfa.verifyOperatorSecondFactor(
      codeFor(setup.secret),
      confirmed.authVersion,
    ),
    errorCode("CONFIGURATION"),
  );
  await db.operatorSecurity.update({
    where: { id: "owner" },
    data: { totpSecretEncrypted: null },
  });
  await assert.rejects(mfa.getOperatorMfaStatus(), errorCode("CONFIGURATION"));
  assert.equal(
    await db.operatorRecoveryCode.count({ where: { usedAt: null } }),
    10,
  );
});
