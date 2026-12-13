import { randomBytes } from "node:crypto";
import { db } from "./db";
import { normalizePhone } from "./customer";

/**
 * Tim 2026-12-12: pilot customers come in by their own link (/i/<token>), not by phone number.
 * There is no SMS service yet, so a phone number alone must not open anyone's stories.
 * The link logs in to the account on that phone; the account is marked free for the pilot.
 */
export const newInviteToken = () => randomBytes(18).toString("base64url");

export async function createInvite(name: string, phoneIn: string) {
  const phone = normalizePhone(phoneIn);
  if (!phone) throw new Error("전화번호 10자리를 넣어 주세요.");
  const account = await db.account.upsert({
    where: { phone },
    update: { pilotFree: true, ...(name ? { name } : {}) },
    create: { phone, name, pilotFree: true },
  });
  return db.invite.create({ data: { token: newInviteToken(), accountId: account.id, name: name || account.name } });
}

/** The link was opened: count it and return the account, or null when the link is off or unknown. */
export async function openInvite(token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const inv = await db.invite.findUnique({ where: { token } });
  if (!inv?.active) return null;
  await db.invite.update({ where: { id: inv.id }, data: { opens: { increment: 1 }, openedAt: new Date() } });
  await db.account.update({ where: { id: inv.accountId }, data: { lastLoginAt: new Date() } });
  return inv;
}
