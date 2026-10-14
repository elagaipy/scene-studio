import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { createCookie, redirect } from "react-router";
import prisma from "../db.server";
import { isDemo, requiredEnv } from "./config.server";
import { getOperatorMfaStatus } from "./operator-mfa.server";

export const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const secretToken = () => randomBytes(32).toString("base64url");
export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("Origin");
  const expected = new URL(process.env.SHOPIFY_APP_URL || request.url).origin;
  if (!origin || origin !== expected)
    throw new Response("Invalid request origin", { status: 403 });
}
export function safeEqual(a: string, b: string) {
  const aa = Buffer.from(a),
    bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
export async function rateLimit(key: string, limit: number, windowMs: number) {
  const now = new Date(),
    start = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const bucketKey = sha256(`${key}:${start.toISOString()}`);
  const bucket = await prisma.rateLimitBucket.upsert({
    where: { key: bucketKey },
    create: { key: bucketKey, windowStart: start, count: 1 },
    update: { count: { increment: 1 } },
  });
  if (bucket.count > limit)
    throw new Response("Too many requests. Please try again later.", {
      status: 429,
      headers: { "Retry-After": String(Math.ceil(windowMs / 1000)) },
    });
}
const operatorCookie = createCookie("__scene_operator", {
  httpOnly: true,
  sameSite: "strict",
  secure: process.env.NODE_ENV === "production",
  // React Router also fetches /operator.data, outside the /operator path boundary.
  path: "/",
  maxAge: 8 * 60 * 60,
});
function signature(value: string) {
  return createHmac("sha256", requiredEnv("OPERATOR_SESSION_SECRET"))
    .update(value)
    .digest("base64url");
}
function credentialVersion() {
  return sha256(requiredEnv("OPERATOR_PASSWORD_HASH")).slice(0, 16);
}
export function verifyOperatorPassword(password: string) {
  const [salt, digest] = requiredEnv("OPERATOR_PASSWORD_HASH").split(":");
  if (!salt || !/^[a-f0-9]{128}$/i.test(digest || "")) return false;
  return safeEqual(scryptSync(password, salt, 64).toString("hex"), digest);
}
export async function createOperatorSession(verifiedMfaVersion?: string) {
  const mfa = await getOperatorMfaStatus();
  if (mfa.enabled && verifiedMfaVersion !== mfa.authVersion)
    throw new Response("Two-step verification is required.", { status: 401 });
  // A version verified just before a concurrent security change is never accepted.
  if (
    verifiedMfaVersion !== undefined &&
    verifiedMfaVersion !== mfa.authVersion
  )
    throw new Response("Security settings changed. Please sign in again.", {
      status: 401,
    });
  const payload = Buffer.from(
    JSON.stringify({
      exp: Date.now() + 8 * 3600000,
      nonce: secretToken(),
      version: credentialVersion(),
      mfaVersion: mfa.authVersion,
      mfa: mfa.enabled,
    }),
  ).toString("base64url");
  return operatorCookie.serialize(`${payload}.${signature(payload)}`);
}
export async function requireOperator(request: Request) {
  if (
    isDemo &&
    ["localhost", "127.0.0.1"].includes(new URL(request.url).hostname)
  )
    return { actor: "local-demo", demo: true };
  const token = (await operatorCookie.parse(request.headers.get("Cookie"))) as
    string | undefined;
  try {
    if (!token) throw new Error("missing");
    if (token.length > 1024 || token.split(".").length !== 2)
      throw new Error("invalid");
    const [payload, mac] = token.split(".");
    if (!payload || !mac || !safeEqual(signature(payload), mac))
      throw new Error("invalid");
    const value = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    if (
      !Number.isFinite(value.exp) ||
      value.exp < Date.now() ||
      value.version !== credentialVersion()
    )
      throw new Error("expired");
    const mfa = await getOperatorMfaStatus();
    if (
      (value.mfaVersion ?? "initial") !== mfa.authVersion ||
      (mfa.enabled && value.mfa !== true) ||
      typeof value.nonce !== "string" ||
      value.nonce.length < 32 ||
      value.nonce.length > 64
    )
      throw new Error("security changed");
    return { actor: "owner", demo: false };
  } catch {
    throw redirect("/operator/login");
  }
}
// Never return the enrollment binding from a loader or expose it in a form.
export async function operatorSessionBinding(request: Request) {
  const operator = await requireOperator(request);
  if (operator.demo)
    throw new Response("Security changes are unavailable in the preview.", {
      status: 403,
    });
  const token = (await operatorCookie.parse(
    request.headers.get("Cookie"),
  )) as string;
  return JSON.parse(
    Buffer.from(token.split(".")[0], "base64url").toString("utf8"),
  ).nonce as string;
}
export const clearOperatorSession = () =>
  operatorCookie.serialize("", { maxAge: 0 });
export const clearLegacyOperatorSession = () =>
  operatorCookie.serialize("", { path: "/operator", maxAge: 0 });

export function issueStorefrontToken(shopId: string) {
  const payload = Buffer.from(
    JSON.stringify({
      shopId,
      nonce: secretToken(),
      exp: Date.now() + 30 * 60000,
    }),
  ).toString("base64url");
  const mac = createHmac("sha256", requiredEnv("STOREFRONT_SESSION_SECRET"))
    .update(payload)
    .digest("base64url");
  return `${payload}.${mac}`;
}
export function verifyStorefrontToken(shopId: string, token: string) {
  try {
    if (token.length > 1024 || token.split(".").length !== 2)
      throw new Error("invalid");
    const [payload, mac] = token.split(".");
    const expected = createHmac(
      "sha256",
      requiredEnv("STOREFRONT_SESSION_SECRET"),
    )
      .update(payload || "")
      .digest("base64url");
    if (!mac || !safeEqual(expected, mac)) throw new Error("signature");
    const value = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    if (
      value.shopId !== shopId ||
      !Number.isFinite(value.exp) ||
      value.exp < Date.now() ||
      value.exp > Date.now() + 31 * 60000 ||
      typeof value.nonce !== "string" ||
      value.nonce.length < 40 ||
      value.nonce.length > 64
    )
      throw new Error("scope");
    return sha256(value.nonce);
  } catch {
    throw new Response("Your styling session expired. Reload the page.", {
      status: 401,
    });
  }
}
