import { cookies } from "next/headers";
import { db } from "./db";
import { hashToken, safeEqual, sign } from "./tokens";

/** Resolve a customer link token to its participant and project, or null. */
export async function resolveToken(token: string) {
  const link = await db.accessLink.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { participant: { include: { project: true } } },
  });
  if (!link || link.revokedAt) return null;
  if (link.expiresAt && link.expiresAt < new Date()) return null;
  return { link, participant: link.participant, project: link.participant.project };
}

const ADMIN_COOKIE = "sk_admin";

export function adminCookieValue(): string {
  return sign(`admin:${process.env.ADMIN_PASSWORD ?? ""}`);
}

export async function isAdmin(): Promise<boolean> {
  if (!process.env.ADMIN_PASSWORD || !process.env.SESSION_SECRET) return false;
  const value = (await cookies()).get(ADMIN_COOKIE)?.value;
  return Boolean(value) && safeEqual(value!, adminCookieValue());
}

export { ADMIN_COOKIE };
