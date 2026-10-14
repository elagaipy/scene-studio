import { createHmac, timingSafeEqual } from "node:crypto";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let result = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      result += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) result += alphabet[(value << (5 - bits)) & 31];
  return result;
}

export function decodeBase32(secret: string): Buffer {
  if (!/^[A-Z2-7]+$/.test(secret)) throw new Error("Invalid base32 secret");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const character of secret) {
    value = (value << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  if ((bits && value & ((1 << bits) - 1)) || bytes.length < 20)
    throw new Error("Invalid base32 secret");
  return Buffer.from(bytes);
}

// RFC 4226 dynamic truncation; RFC 6238 uses a 30-second moving counter.
export function hotp(
  secret: string,
  counter: number,
  digits: 6 | 8 = 6,
): string {
  if (!Number.isSafeInteger(counter) || counter < 0)
    throw new Error("Invalid TOTP counter");
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", decodeBase32(secret))
    .update(message)
    .digest();
  const offset = digest[digest.length - 1] & 15;
  const truncated = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(truncated % 10 ** digits).padStart(digits, "0");
}

export const totpCounter = (timeMs: number) => Math.floor(timeMs / 30_000);

export function matchingTotpCounter(
  secret: string,
  code: string,
  timeMs: number,
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = totpCounter(timeMs);
  // Prefer the newest counter in the extremely unlikely event of a collision.
  let matched: number | null = null;
  for (const offset of [-1, 0, 1]) {
    const counter = current + offset;
    if (
      counter >= 0 &&
      timingSafeEqual(Buffer.from(hotp(secret, counter)), Buffer.from(code))
    )
      matched = counter;
  }
  return matched;
}
