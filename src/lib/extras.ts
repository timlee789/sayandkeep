import { db } from "./db";
import { logEvent } from "./flow";

/**
 * DEC-043 (Tim 2026-12-06): fixes past the free ones are not charged one by one. They add up on the story
 * (Project.extraCents, shown on the screen) and are charged once, when the video is approved:
 *   script edits — always free · pictures — 2 free per scene, then $0.50 · the video — 1 free, then $1 ·
 *   a longer script after the payment — the difference (DEC-045 Q8) · our own mistakes — free (Tim takes them off).
 * The customer hears first (a text on Tim's list); the saved card is charged when Tim marks that text sent.
 * Fake payment for now (DEC-018); a failed charge never holds back the video (DEC-045 Q6).
 * Only the 7-step stories (steps7); older stories keep their redo limits.
 */
export const FREE_PICTURE_FIXES = 2;
export const PICTURE_FIX_CENTS = 50;
export const MAX_PICTURE_FIXES = 6; // per scene, free and paid together — the PC's time has a limit too
export const FREE_VIDEO_FIXES = 1;
export const VIDEO_FIX_CENTS = 100;

export async function addExtra(projectId: string, cents: number, what: "picture" | "video" | "length", detail: Record<string, unknown> = {}) {
  if (cents <= 0) return;
  await db.project.update({ where: { id: projectId }, data: { extraCents: { increment: cents } } });
  await logEvent(projectId, "extra_added", { what, cents, ...detail });
}

/** [좋아요] (or the automatic approval): the extras become one pending payment and a text for Tim to send. */
export async function settleExtras(projectId: string) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (!p.steps7 || p.extraCents <= 0 || !p.accountId) return null;
  const open = await db.payment.findFirst({ where: { addonFor: projectId, kind: "extras", status: { in: ["pending", "paid"] } } });
  if (open) return open;
  const pay = await db.payment.create({ data: { accountId: p.accountId, amountCents: p.extraCents, stories: 0, kind: "extras", addonFor: projectId, status: "pending" } });
  const { addText } = await import("./texts");
  await addText(projectId, "extras_due");
  await logEvent(projectId, "extras_due", { cents: p.extraCents, paymentId: pay.id });
  return pay;
}

/** Tim sent the extras text → the saved card is charged (fake checkout for now). */
export async function chargeExtras(projectId: string) {
  const pay = await db.payment.findFirst({ where: { addonFor: projectId, kind: "extras", status: "pending" } });
  if (!pay) return null;
  await db.payment.update({ where: { id: pay.id }, data: { status: "paid", method: "saved_card", paidAt: new Date() } });
  await logEvent(projectId, "extras_paid", { cents: pay.amountCents, provider: pay.provider });
  return pay;
}
