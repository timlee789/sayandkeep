import { db } from "./db";
import { logEvent } from "./flow";
import { addText, PICTURE_HOURS, skipPictureTexts } from "./texts";

/**
 * Tim 2026-12-04 (설계 그림먼저확인 v2): the customer approves the scene pictures before the video.
 *
 *   paid → pictures drawn (moving scenes stop at their picture) → status "pictures_review",
 *   text "그림이 나왔어요, 24시간 안에 확인" → the customer fixes (same circle + words screen,
 *   twice per scene) or approves → no answer for 24 hours counts as approved → the moving scenes
 *   are made from the approved pictures → narration, edit → Tim checks → text with the files.
 *
 * After the video there are no more fixes, except where it differs from the approved story or
 * pictures (3 days).
 */

const HOUR = 60 * 60 * 1000;
/** A fix was done but the customer did not approve: text them about the fixed pictures after this. */
export const FIXED_TEXT_AFTER_MIN = 10;

async function busy(projectId: string, kinds?: string[]) {
  const { ACTIVE } = await import("./aiGen");
  return db.aiJob.count({ where: { projectId, step: { in: ACTIVE }, ...(kinds ? { kind: { in: kinds } } : {}) } });
}

/** All scene pictures are in (none still being drawn): ask the customer to look. From maybeReady. */
export async function picturesIn(projectId: string) {
  const moved = await db.project.updateMany({ where: { id: projectId, status: "collecting_assets", picturesOkAt: null }, data: { status: "pictures_review" } });
  if (!moved.count) return;
  await logEvent(projectId, "pictures_ready");
  await addText(projectId, "pictures_ready");
}

/**
 * [이 그림들로 영상 만들어 주세요], or 24 hours without an answer. Every picture becomes final,
 * the moving scenes start from their approved picture, and we go on making the video.
 */
export async function approvePictures(projectId: string, by: "customer" | "auto") {
  if (await busy(projectId, ["edit", "image"])) return false; // a fix is still being made
  const moved = await db.project.updateMany({ where: { id: projectId, status: "pictures_review" }, data: { status: "collecting_assets", picturesOkAt: new Date() } });
  if (!moved.count) return false;
  const sc = await db.scenario.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { scenes: { orderBy: { order: "asc" } } } });
  const sceneIds = (sc?.scenes ?? []).map((s) => s.id);
  await db.sceneAsset.updateMany({ where: { sceneId: { in: sceneIds }, kind: "visual", status: "review" }, data: { status: "ok" } });
  await skipPictureTexts(projectId);
  await logEvent(projectId, "pictures_approved", by === "auto" ? { auto: true, hours: PICTURE_HOURS } : undefined);

  const { queueClip, scheduleAiJobs } = await import("./aiGen");
  let clips = 0;
  for (const s of sc?.scenes ?? []) {
    if (s.choice !== "ai_video") continue;
    const pic = await db.sceneAsset.findFirst({ where: { sceneId: s.id, kind: "visual", status: "ok", mime: { startsWith: "image/" } }, orderBy: { createdAt: "desc" } });
    // DEC-042 D3: the customer's own photo is not made to move by the AI (a still photo with the slow push-in)
    if (pic?.source === "customer") continue;
    if (pic && (await queueClip(s.id, pic.id))) clips++;
  }
  // DEC-038 ②: the approved readings are lip-synced to the person card (the PC), piece by piece
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { videoKind: true } });
  if (project.videoKind === "talking") {
    const { queueLipsync } = await import("./talking");
    clips += await queueLipsync(projectId);
  }
  if (clips) await scheduleAiJobs(projectId);
  const { maybeReady } = await import("./collect");
  await maybeReady(projectId);
  return true;
}

/**
 * Mac worker, about once a minute:
 *   - 24 hours after the latest picture text without an answer → approved;
 *   - a fix finished and the customer has not approved it within 10 minutes → text "고친 그림".
 */
export async function picturesTick(now = new Date()) {
  const waiting = await db.project.findMany({ where: { status: "pictures_review", making: "v4" }, select: { id: true, code: true, picturesAt: true } });
  const approved: string[] = [];
  const texted: string[] = [];
  for (const p of waiting) {
    if (await busy(p.id)) continue;
    if (p.picturesAt && now.getTime() - p.picturesAt.getTime() >= PICTURE_HOURS * HOUR) {
      if (await approvePictures(p.id, "auto")) approved.push(p.code);
      continue;
    }
    const lastText = await db.textTodo.findFirst({ where: { projectId: p.id, kind: { in: ["pictures_ready", "pictures_fixed"] } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    const since = lastText?.createdAt ?? p.picturesAt ?? new Date(0);
    const fix = await db.event.findFirst({ where: { projectId: p.id, type: { in: ["ai_fix_done", "ai_job_done"] }, createdAt: { gt: since } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (fix && now.getTime() - fix.createdAt.getTime() >= FIXED_TEXT_AFTER_MIN * 60 * 1000) {
      await addText(p.id, "pictures_fixed");
      texted.push(p.code);
    }
  }
  return { approved, texted };
}
