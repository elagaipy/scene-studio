import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { Session } from "@shopify/shopify-api";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import type { PrismaClient } from "@prisma/client";

type TokenField = "accessToken" | "refreshToken";
type SessionContext = Pick<Session, "id" | "shop">;

export class SessionEncryptionError extends Error {
  constructor() {
    super(
      "Stored Shopify session could not be verified. Reauthentication is required.",
    );
    this.name = "SessionEncryptionError";
  }
}

export function sessionEncryptionKey(): Buffer {
  const value = process.env.SESSION_ENCRYPTION_KEY;
  if (value) {
    if (!/^[a-f0-9]{64}$/i.test(value))
      throw new Error(
        "SESSION_ENCRYPTION_KEY must contain exactly 64 hexadecimal characters.",
      );
    return Buffer.from(value, "hex");
  }
  if (
    process.env.DEMO_MODE === "true" &&
    process.env.NODE_ENV !== "production"
  ) {
    // Stable across local preview restarts; never used for real installations.
    return createHash("sha256")
      .update("local-scene-demo-session-key-do-not-use-in-production")
      .digest();
  }
  throw new Error(
    "SESSION_ENCRYPTION_KEY is required to store Shopify sessions securely.",
  );
}

function contextData(context: SessionContext, field: TokenField): Buffer {
  return Buffer.from(
    JSON.stringify({
      purpose: "shopify-session",
      version: 1,
      shop: context.shop,
      id: context.id,
      field,
    }),
    "utf8",
  );
}

export function sealSessionToken(
  value: string,
  context: SessionContext,
  field: TokenField,
  key: Buffer,
): string {
  if (key.length !== 32) throw new SessionEncryptionError();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(contextData(context, field));
  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return [
    "enc",
    "v1",
    nonce.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

function encodedBytes(value: string): Buffer {
  if (!/^[a-zA-Z0-9_-]+$/.test(value)) throw new SessionEncryptionError();
  const bytes = Buffer.from(value, "base64url");
  if (bytes.toString("base64url") !== value) throw new SessionEncryptionError();
  return bytes;
}

export function openSessionToken(
  value: string,
  context: SessionContext,
  field: TokenField,
  key: Buffer,
): string {
  try {
    const parts = value.split(":");
    if (
      key.length !== 32 ||
      parts.length !== 5 ||
      parts[0] !== "enc" ||
      parts[1] !== "v1"
    )
      throw new SessionEncryptionError();
    const nonce = encodedBytes(parts[2]);
    const tag = encodedBytes(parts[3]);
    const encrypted = encodedBytes(parts[4]);
    if (nonce.length !== 12 || tag.length !== 16)
      throw new SessionEncryptionError();
    const cipher = createDecipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(contextData(context, field));
    cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(encrypted), cipher.final()]).toString(
      "utf8",
    );
  } catch {
    // Neither ciphertext, plaintext nor key is included in errors or logs.
    throw new SessionEncryptionError();
  }
}

export class EncryptedPrismaSessionStorage<
  T extends PrismaClient,
> extends PrismaSessionStorage<T> {
  private readonly encryptionKey: Buffer;

  constructor(prisma: T) {
    const key = sessionEncryptionKey();
    super(prisma);
    this.encryptionKey = key;
  }

  override async storeSession(session: Session): Promise<boolean> {
    // The caller may continue using its Session for an Admin request immediately
    // after storing. Encrypt a clone so its in-memory credentials stay intact.
    const copy = new Session(session.toObject());
    if (copy.accessToken)
      copy.accessToken = sealSessionToken(
        copy.accessToken,
        copy,
        "accessToken",
        this.encryptionKey,
      );
    if (copy.refreshToken)
      copy.refreshToken = sealSessionToken(
        copy.refreshToken,
        copy,
        "refreshToken",
        this.encryptionKey,
      );
    return super.storeSession(copy);
  }

  private decrypted(session: Session): Session {
    const copy = new Session(session.toObject());
    if (copy.accessToken)
      copy.accessToken = openSessionToken(
        copy.accessToken,
        copy,
        "accessToken",
        this.encryptionKey,
      );
    if (copy.refreshToken)
      copy.refreshToken = openSessionToken(
        copy.refreshToken,
        copy,
        "refreshToken",
        this.encryptionKey,
      );
    return copy;
  }

  override async loadSession(id: string): Promise<Session | undefined> {
    const session = await super.loadSession(id);
    if (!session) return undefined;
    try {
      return this.decrypted(session);
    } catch (error) {
      if (error instanceof SessionEncryptionError) return undefined;
      throw error;
    }
  }

  override async findSessionsByShop(shop: string): Promise<Session[]> {
    const sessions = await super.findSessionsByShop(shop);
    const verified: Session[] = [];
    for (const session of sessions) {
      try {
        verified.push(this.decrypted(session));
      } catch (error) {
        if (!(error instanceof SessionEncryptionError)) throw error;
      }
    }
    return verified;
  }
}
