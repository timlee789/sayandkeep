import { randomBytes } from "node:crypto";
import { db } from "./db";
import { markLogin, normalizePhone } from "./customer";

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
    update: { pilotFree: true, isTest: false, ...(name ? { name } : {}) }, // an invited person is a customer, also when they had signed up before the beta
    create: { phone, name, pilotFree: true },
  });
  return db.invite.create({ data: { token: newInviteToken(), accountId: account.id, name: name || account.name } });
}

/**
 * A messenger (iMessage, 카카오톡 …) opens a link by itself to show its preview: that is not the guest coming in. Named
 * one by one: "bot" alone would also be a phone (CUBOT), "kakaotalk" alone its own browser with a person in it.
 */
const PREVIEW = /facebookexternalhit|facebot|twitterbot|kakaotalk-scrap|whatsapp\/|telegrambot|slackbot|discordbot|linkedinbot|skypeuripreview|line-poker|bingpreview|googlebot|applebot/i;
export const isPreview = (userAgent: string | null) => PREVIEW.test(userAgent ?? "");

/** The link was opened: count it and return the account, or null when the link is off or unknown. */
export async function openInvite(token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const inv = await db.invite.findUnique({ where: { token } });
  if (!inv?.active) return null;
  await db.invite.update({ where: { id: inv.id }, data: { opens: { increment: 1 }, openedAt: new Date() } });
  await markLogin(inv.accountId);
  return inv;
}
