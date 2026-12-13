import { db } from "./db";
import { logEvent } from "./flow";
import { addText, PICTURE_HOURS, REMIND_HOURS, skipPictureTexts, UNSEEN_FREE_SCENES } from "./texts";

/**
 * Tim 2026-12-04 (설계 그림먼저확인 v2): the customer approves the scene pictures before the video.
 *
 *   paid → pictures drawn (moving scenes stop at their picture) → status "pictures_review",
 *   text "그림이 나왔어요, 이틀 안에 확인" → the customer fixes (same circle + words screen,
 *   twice per scene) or approves → no answer for PICTURE_HOURS counts as approved → the moving
 *   scenes are made from the approved pictures → narration, edit → Tim checks → text with the files.
 *
 * After the video there are no more fixes, except where it differs from the approved story or
 * pictures (3 days).
 *
 * DEC-042 D5 (설계 2-5): 48 hours instead of 24; opening the pictures page is recorded
 * (pictures_viewed); not opened after 24 hours → a reminder text and a call on the admin board;
 * approved by the clock and never opened → pictures_unseen: after the video, up to 3 scenes are
 * fixed free (not only the places that came out different).
 */

const HOUR = 60 * 60 * 1000;
/** A fix was done but the customer did not approve: text them about the fixed pictures after this. */
export const FIXED_TEXT_AFTER_MIN = 10;

async function busy(projectId: string, kinds?: string[]) {
  const { ACTIVE } = await import("./aiGen");
  return db.aiJob.count({ where: { projectId, step: { in: ACTIVE }, ...(kinds ? { kind: { in: kinds } } : {}) } });
}

/**
 * The customer opened the pictures page (not Tim's look from the admin side): recorded once per
 * round (a round starts when a picture text is sent, picturesAt).
 */
export async function picturesViewed(projectId: string, since: Date | null) {
  const seen = await db.event.count({ where: { projectId, type: "pictures_viewed", ...(since ? { createdAt: { gte: since } } : {}) } });
  if (!seen) await logEvent(projectId, "pictures_viewed");
}

/** Not opened in this round yet (since picturesAt). */
export async function picturesNotSeen(projectId: string, since: Date | null) {
  return !(await db.event.count({ where: { projectId, type: "pictures_viewed", ...(since ? { createdAt: { gte: since } } : {}) } }));
}

/** The pictures were used by the clock without the customer ever opening them: free fixes after the video. */
export async function picturesUnseen(projectId: string) {
  return (await db.event.count({ where: { projectId, type: "pictures_unseen" } })) > 0;
}

/**
 * All scene pictures are in (none still being drawn): ask the customer to look. From maybeReady.
 * Tim 2026-12-12 ("관리자가 먼저 보고 엉뚱한 것은 재작업을 해서 고객에게"): with gatePictures (on by default) the
 * pictures go to Tim first (status pictures_tim_review); Tim redraws odd ones and sends them with
 * sendPicturesToCustomer. The customer's hours (picturesAt) start only then.
 */
export async function picturesIn(projectId: string) {
  const p = await db.project.findUnique({ where: { id: projectId }, select: { gatePictures: true } });
  const toTim = p?.gatePictures ?? true;
  const moved = await db.project.updateMany({
    where: { id: projectId, status: "collecting_assets", picturesOkAt: null },
    data: { status: toTim ? "pictures_tim_review" : "pictures_review" },
  });
  if (!moved.count) return;
  if (toTim) {
    await logEvent(projectId, "pictures_to_tim");
    return;
  }
  await logEvent(projectId, "pictures_ready");
  await addText(projectId, "pictures_ready");
}

/** Tim's redraws (they are not the customer's fixes: not counted, not charged). */
export const TIM_REDO = "tim_redo";

/**
 * Tim looked at every scene picture: [모두 좋아요 → 고객에게 보내기]. Waits while a redraw is still being made.
 * Returns an error in words, or null when sent.
 */
export async function sendPicturesToCustomer(projectId: string): Promise<string | null> {
  if (await busy(projectId)) return "아직 다시 그리는 그림이 있어요. 다 그려지면 보내 주세요.";
  // a redraw that failed on the PC leaves the scene without a picture: not sent like that
  const { collectProgress } = await import("./collect");
  const prog = await collectProgress(projectId);
  const empty = (prog?.rows ?? []).map((r, i) => ({ r, n: i + 1 })).filter(({ r }) => r.visual !== "review" && r.visual !== "done");
  if (empty.length) return `장면 ${empty.map((e) => e.n).join(", ")}에 그림이 없어요. [다시 그리기]를 한 번 더 눌러 주세요.`;
  const moved = await db.project.updateMany({ where: { id: projectId, status: "pictures_tim_review" }, data: { status: "pictures_review" } });
  if (!moved.count) return "이미 보냈거나 지금은 보낼 수 없는 이야기예요. 화면을 새로 열어 주세요.";
  const redos = await db.sceneAsset.count({ where: { kind: "visual", status: TIM_REDO, scene: { scenario: { projectId, status: "approved" } } } });
  await logEvent(projectId, "pictures_tim_ok", { timRedos: redos });
  await logEvent(projectId, "pictures_ready");
  await addText(projectId, "pictures_ready");
  return null;
}

/**
 * Screen C (DEC-049 2·3, C4): the reading and the person card are in → "사진 넣기" (the same status and 48 hours as
 * the scene pictures, its own page). Claude first places the photos the customer already gave while telling.
 */
export async function photosIn(projectId: string) {
  const moved = await db.project.updateMany({ where: { id: projectId, status: "collecting_assets", picturesOkAt: null }, data: { status: "pictures_review" } });
  if (!moved.count) return;
  // the readings are cut by now: measure them once here (the worker) for the page's times and the photo rules
  const { measuredTimes, placePhotos, planAiBroll } = await import("./broll");
  const times = await measuredTimes(projectId);
  await logEvent(projectId, "photos_ready", times ? { times } : undefined);
  await addText(projectId, "pictures_ready");
  await placePhotos(projectId);
  // C4b: the sentences an AI picture could show where photos are too few (the page tells the customer)
  await planAiBroll(projectId);
}

/**
 * Tim 2026-12-07: "3분 이내의 짧은 영상은 한 페이지에 다 보여주는 것이 가능한데 10분 정도 영상이면 엄청 긴 화면이
 * 될 것 같습니다." → then (2): "컷이 10개가 넘어갈 경우 10개씩 보여주고 다음 화면에서 나머지 화면이 나오도록".
 * Up to 10 scenes (title cards counted, as they are shown): one page. More: pages of 10, the rest on the last
 * page; each approved in turn (event pictures_part_ok); the last page's [모두 좋아요] approves them all.
 */
export const PART_SCENES = 10;
export function pictureParts(scenes: unknown[]): number[][] {
  const idx = scenes.map((_, i) => i);
  const out: number[][] = [];
  for (let i = 0; i < idx.length; i += PART_SCENES) out.push(idx.slice(i, i + PART_SCENES));
  return out.length ? out : [[]];
}
/** The parts the customer approved since the pictures came (fixes after that do not undo it). */
export async function partsOk(projectId: string, since: Date | null) {
  const ev = await db.event.findMany({ where: { projectId, type: "pictures_part_ok", ...(since ? { createdAt: { gte: since } } : {}) }, select: { detail: true } });
  return ev.map((e) => Number((e.detail as { part?: number } | null)?.part)).filter((n) => Number.isFinite(n));
}

/**
 * [이 그림들로 영상 만들어 주세요], or PICTURE_HOURS without an answer. Every picture becomes final,
 * the moving scenes start from their approved picture, and we go on making the video.
 */
export async function approvePictures(projectId: string, by: "customer" | "auto") {
  if (await busy(projectId, ["edit", "image", "stock"])) return false; // a fix is still being made (or a Pixabay background)
  const moved = await db.project.updateMany({ where: { id: projectId, status: "pictures_review" }, data: { status: "collecting_assets", picturesOkAt: new Date() } });
  if (!moved.count) return false;
  const sc = await db.scenario.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { scenes: { orderBy: { order: "asc" } } } });
  const sceneIds = (sc?.scenes ?? []).map((s) => s.id);
  await db.sceneAsset.updateMany({ where: { sceneId: { in: sceneIds }, kind: "visual", status: "review" }, data: { status: "ok" } });
  await skipPictureTexts(projectId);
  await logEvent(projectId, "pictures_approved", by === "auto" ? { auto: true, hours: PICTURE_HOURS } : undefined);
  // DEC-042 D5: never opened at all → up to 3 scenes are fixed free after the video
  if (by === "auto" && !(await db.event.count({ where: { projectId, type: "pictures_viewed" } })))
    await logEvent(projectId, "pictures_unseen", { freeScenes: UNSEEN_FREE_SCENES });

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
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  // Screen C (C4b): the AI pictures that go in with the customer's photos — drawn first, before the lip-sync
  const { screenC } = await import("./talking");
  if (screenC(project)) {
    const { aiBrollNow, planAiBroll, queueAiBroll } = await import("./broll");
    await planAiBroll(projectId); // only when it was not done when the photo page opened
    await aiBrollNow(projectId, { fix: true });
    clips += await queueAiBroll(projectId);
  }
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
 *   - PICTURE_HOURS after the latest picture text without an answer → approved;
 *   - DEC-042 D5: REMIND_HOURS and the pictures page not opened in this round → text "아직 못 보셨어요" (once);
 *   - a fix finished and the customer has not approved it within 10 minutes → text "고친 그림".
 */
export async function picturesTick(now = new Date()) {
  const waiting = await db.project.findMany({ where: { status: "pictures_review", making: "v4" }, select: { id: true, code: true, picturesAt: true } });
  const approved: string[] = [];
  const texted: string[] = [];
  const reminded: string[] = [];
  for (const p of waiting) {
    if (await busy(p.id)) continue;
    if (p.picturesAt && now.getTime() - p.picturesAt.getTime() >= PICTURE_HOURS * HOUR) {
      if (await approvePictures(p.id, "auto")) approved.push(p.code);
      continue;
    }
    if (p.picturesAt && now.getTime() - p.picturesAt.getTime() >= REMIND_HOURS * HOUR && (await picturesNotSeen(p.id, p.picturesAt))) {
      const sent = await db.textTodo.count({ where: { projectId: p.id, kind: "pictures_remind", createdAt: { gte: p.picturesAt } } });
      if (!sent) {
        await addText(p.id, "pictures_remind");
        reminded.push(p.code);
      }
    }
    const lastText = await db.textTodo.findFirst({ where: { projectId: p.id, kind: { in: ["pictures_ready", "pictures_fixed"] } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    const since = lastText?.createdAt ?? p.picturesAt ?? new Date(0);
    const fix = await db.event.findFirst({ where: { projectId: p.id, type: { in: ["ai_fix_done", "ai_job_done"] }, createdAt: { gt: since } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (fix && now.getTime() - fix.createdAt.getTime() >= FIXED_TEXT_AFTER_MIN * 60 * 1000) {
      await addText(p.id, "pictures_fixed");
      texted.push(p.code);
    }
  }
  return { approved, texted, reminded };
}
