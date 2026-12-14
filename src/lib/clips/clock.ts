import { db } from "../db";
import { logEvent } from "../flow";
import { addText } from "../texts";
import { settleExtras } from "../extras";
import { EDIT_HOURS, FINAL_DAYS } from "./common";

/**
 * Tim 2026-12-13 — the two clocks of ③ and the finish. No worker media code here (the customer's server actions and
 * the page use it too).
 *   D9: the 48 hours of the edit check count from the edit_ready text (when Tim pressed [보냈어요], else when it was
 *       put on his list — the same rule as the other texts), never before the edit was made. The screen shows the
 *       real deadline from here.
 *   D6: the finished video: 7 days without an answer → finished, exactly like the customer's [좋아요, 받을게요].
 */
const HOUR = 3600 * 1000;

async function textStart(projectId: string, kinds: string[], after: Date) {
  const t = await db.textTodo.findFirst({ where: { projectId, kind: { in: kinds }, createdAt: { gte: new Date(after.getTime() - 60 * 1000) } }, orderBy: { createdAt: "desc" } });
  return t ? (t.sentAt ?? t.createdAt) : null;
}

/** D9: when the edit on screen is approved by itself (null: no edit shown). */
export async function editDeadline(projectId: string, editAt: Date | null) {
  if (!editAt) return null;
  const sent = await textStart(projectId, ["edit_ready"], editAt);
  const start = sent && sent > editAt ? sent : editAt;
  return new Date(start.getTime() + EDIT_HOURS * HOUR);
}

/** D6: when the finished video on screen is finished by itself (null: not known yet). */
export async function finalDeadline(projectId: string) {
  // the video was shown again: made (again), or Tim showed it again after the customer's words, or back from 목소리
  const e = await db.event.findFirst({
    where: { projectId, type: { in: ["clips_final_ready", "clips_back_to_final", "clips_voice_keep", "clips_voice_pick"] } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (!e) return null;
  const sent = await textStart(projectId, ["clips_video_check", "video_check"], e.createdAt);
  const start = sent && sent > e.createdAt ? sent : e.createdAt;
  return new Date(start.getTime() + FINAL_DAYS * 24 * HOUR);
}

/**
 * The customer's [좋아요, 받을게요] — and D6, 7 days without an answer. Only while the video is still waiting, so a
 * customer's own answer at the same moment wins. Delivered (deliveredAt via the text), extras settled once.
 */
export async function finishClips(projectId: string, by: "customer" | "time") {
  const moved = await db.project.updateMany({ where: { id: projectId, status: "clips_final_review" }, data: { status: "delivered" } });
  if (moved.count === 0) return false;
  await addText(projectId, "clips_video_ready");
  await settleExtras(projectId);
  await logEvent(projectId, "clips_final_ok", by === "time" ? { auto: true, days: FINAL_DAYS } : undefined);
  return true;
}
