import { db } from "./db";
import { logEvent } from "./flow";

/**
 * DEC-043 (Tim 2026-12-06): fixes past the free ones are not charged one by one. They add up on the story
 * (Project.extraCents, shown on the screen) and are charged once, when the video is approved:
 *   script edits — always free · pictures — 1 free for every 5 scenes of the story, then $0.50 · the video —
 *   1 free, then $1 ·
 *   a longer script after the payment — the difference (DEC-045 Q8) · our own mistakes — free (Tim takes them off).
 * The customer hears first (a text on Tim's list); the saved card is charged when Tim marks that text sent.
 * Fake payment for now (DEC-018); a failed charge never holds back the video (DEC-045 Q6).
 * Only the 7-step stories (steps7); older stories keep their redo limits.
 */
/**
 * Tim 2026-12-12: one fix rule for all three services — the pictures, the video and the edit (③) are each fixed
 * 2 times free for the whole story, then $1 a time (was: pictures 1 free per 5 scenes then $0.50, video 1 free).
 */
export const FREE_FIXES = 2;
export const FIX_CENTS = 100;
/** The rule in words, for every screen that states it. */
export const FIX_RULE = `고치기는 그림·영상 각각 ${FREE_FIXES}번까지 무료, 그 뒤로는 한 번에 $${FIX_CENTS / 100}`;
/** A4 (Tim 2026-12-13): a pilot customer pays nothing — no "$1" in the rule they read. */
export const PILOT_FIX_RULE = "시범 기간이라 고치기는 모두 무료예요";
export const fixRuleFor = (pilot: boolean) => (pilot ? PILOT_FIX_RULE : FIX_RULE);
export const PICTURE_FIX_CENTS = FIX_CENTS;
export const MAX_PICTURE_FIXES = 6; // per scene, free and paid together — the PC's time has a limit too

/**
 * The free picture fixes belong to the whole story, any scene (Tim 2026-12-07). Since Tim 2026-12-12: FREE_FIXES for
 * every story (it was 1 for every 5 scenes) — Tim looks at the pictures first now (gatePictures).
 */
export const freePictureFixes = () => FREE_FIXES;
/** Tim 2026-12-07: one customer fixes at most this many scenes at the same time (the PC is shared). */
export const MAX_FIXING = 2;

/** The story's picture fixes: free ones, used ones (free and paid), free ones left. Scenes = the drawn scenes. */
export async function pictureFixes(projectId: string) {
  const sc = await db.scenario.findFirst({
    where: { projectId, status: "approved" },
    orderBy: { version: "desc" },
    select: { id: true, scenes: { select: { choice: true } } },
  });
  const scenes = sc?.scenes.filter((s) => s.choice === "ai_image" || s.choice === "ai_video").length ?? 0;
  const used = sc ? await db.sceneAsset.count({ where: { kind: "visual", status: "redo", scene: { scenarioId: sc.id } } }) : 0;
  const free = freePictureFixes();
  return { scenes, free, used, freeLeft: Math.max(0, free - used) };
}

/** After a picture fix is counted (the asset marked "redo"): past the story's free ones → FIX_CENTS, added up. */
export async function chargePictureFix(projectId: string, sceneId: string) {
  const f = await pictureFixes(projectId);
  if (f.used > f.free) await addExtra(projectId, PICTURE_FIX_CENTS, "picture", { sceneId, fix: f.used, free: f.free });
}
export const FREE_VIDEO_FIXES = FREE_FIXES;
export const VIDEO_FIX_CENTS = FIX_CENTS;

export async function addExtra(projectId: string, cents: number, what: "picture" | "video" | "length", detail: Record<string, unknown> = {}) {
  if (cents <= 0) return;
  // Tim 2026-12-12: pilot customers pay nothing — the fix is only written down
  const p = await db.project.findUnique({ where: { id: projectId }, select: { account: { select: { pilotFree: true } } } });
  if (p?.account?.pilotFree) return logEvent(projectId, "extra_free", { what, cents, ...detail });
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
  const { stripeOn, chargeSaved } = await import("./stripe");
  if (stripeOn()) {
    // Tim 2026-12-14: the card kept at the first payment; if it cannot be charged the payment stays pending (logged)
    if (!(await chargeSaved(projectId, pay))) return null;
    await logEvent(projectId, "extras_paid", { cents: pay.amountCents, provider: "stripe" });
    return pay;
  }
  await db.payment.update({ where: { id: pay.id }, data: { status: "paid", method: "saved_card", paidAt: new Date() } });
  await logEvent(projectId, "extras_paid", { cents: pay.amountCents, provider: pay.provider });
  return pay;
}
