import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** A long unguessable token for customer links. Only its hash is stored. */
export function newToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function sign(value: string): string {
  return createHmac("sha256", process.env.SESSION_SECRET ?? "").update(value).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
