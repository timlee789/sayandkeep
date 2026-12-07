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
export const PICTURE_FIX_CENTS = 50;
export const MAX_PICTURE_FIXES = 6; // per scene, free and paid together — the PC's time has a limit too

/**
 * Tim 2026-12-07: "총 10개의 컷이면 고객은 그중에 2개의 장면만 수정이 가능하도록 … 20개 컷이면 4개, 30개 컷이면
 * 6개 … 이를 넘어갈 경우 유료 수정". The free picture fixes belong to the whole story (not 2 per scene: a 10-minute
 * story has 50+ scenes, and every fix takes the one PC's time from the other customers). Any scene, any fix.
 */
export const SCENES_PER_FREE_FIX = 5;
export const freePictureFixes = (scenes: number) => Math.max(1, Math.round(scenes / SCENES_PER_FREE_FIX));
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
  const free = freePictureFixes(scenes);
  return { scenes, free, used, freeLeft: Math.max(0, free - used) };
}

/** After a picture fix is counted (the asset marked "redo"): past the story's free ones → $0.50, added up. */
export async function chargePictureFix(projectId: string, sceneId: string) {
  const f = await pictureFixes(projectId);
  if (f.used > f.free) await addExtra(projectId, PICTURE_FIX_CENTS, "picture", { sceneId, fix: f.used, free: f.free });
}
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
