import { access, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { db } from "./db";
import { logEvent } from "./flow";
import { removeCachedCopy, removeFile } from "./storage";
import { COMFY_INPUT_WIN, WORK, requestName, sendJob } from "./relay";
import { ACTIVE } from "./aiGen";

/**
 * Design v4 (A5 · A1 promise): "사진은 그림 속 주인공을 그리는 데만 쓰고, 영상을 받으신 뒤 지워요."
 * When the customer approves the finished video (or Tim presses "사진 지금 지우기"), the photo goes:
 *   1. the stored file (Vercel Blob or the Mac disk) and its Showing row;
 *   2. its copies on the Work drive (_ai_runs/<CODE>/ref_inputs/*-face-*.png) and in ComfyUI's
 *      input folder on the PC (sayandkeep_<CODE>-S*_face_ref_*.png).
 * Step 2 needs the Work drive: on the Mac it happens at once; on Vercel a "photo_copies_wanted"
 * event is left for the Mac worker. The character card (words) and the finished pictures stay.
 * The photo was also sent to Claude once to write the card; it is not kept there by us.
 */

const SAFE_CODE = /^[A-Za-z0-9_-]+$/;

/**
 * Everything the customer gave us as a photo, once they have the video: the A5 / ② person photo and
 * (Tim 2026-12-05 "배경 사진도 영상 승인 뒤 지워 주세요") the ② background photos. Never throws.
 */
export async function deleteCustomerPhotos(projectId: string, why: "video_approved" | "tim") {
  const p = await db.project.findUnique({ where: { id: projectId }, select: { lookPhotoId: true } });
  const look = p?.lookPhotoId ? await deleteLookPhoto(projectId, why) : { ok: false, reason: "no_photo" };
  const backgrounds = await deleteBackgroundPhotos(projectId, why);
  return { look, backgrounds };
}

/**
 * ② the customer's own background photos (backgroundPhoto.ts): the stored files go, the rows stay as
 * status "gone" (the scene falls back to its AI picture if the video is ever made again). Every one
 * goes, also the ones the customer replaced or took back. The finished video keeps what it showed.
 */
export async function deleteBackgroundPhotos(projectId: string, why: "video_approved" | "tim"): Promise<number> {
  try {
    const photos = await db.sceneAsset.findMany({
      where: { kind: "visual", source: "customer", tool: "background_photo", status: { not: "gone" }, scene: { scenario: { projectId } } },
      select: { id: true, filePath: true },
    });
    for (const a of photos) {
      await removeFile(a.filePath).catch(() => {}); // already gone is fine
      await db.sceneAsset.update({ where: { id: a.id }, data: { status: "gone" } });
    }
    if (!photos.length) return 0;
    await logEvent(projectId, "background_photos_deleted", { why, count: photos.length });
    // on Vercel: the Mac worker still has cached copies from making the video
    if (!(await workDriveHere())) await logEvent(projectId, "photo_copies_wanted", {});
    return photos.length;
  } catch (error) {
    await logEvent(projectId, "background_photos_delete_failed", { why, error: error instanceof Error ? error.message.slice(0, 300) : "unknown" }).catch(() => {});
    return 0;
  }
}

/** Delete the customer's A5 photo. Returns why not when it cannot be done now. Never throws. */
export async function deleteLookPhoto(projectId: string, why: "video_approved" | "tim"): Promise<{ ok: boolean; reason?: string }> {
  try {
    const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
    if (!p.lookPhotoId) return { ok: false, reason: "no_photo" };
    // A face fix still running would fail without the photo.
    const busy = await db.aiJob.count({ where: { projectId, step: { in: ACTIVE } } });
    if (busy > 0) return { ok: false, reason: "busy" };

    const photo = await db.showing.findFirst({ where: { id: p.lookPhotoId, projectId } });
    if (photo) {
      await removeFile(photo.filePath);
      await db.showing.delete({ where: { id: photo.id } });
    }
    await db.project.update({ where: { id: projectId }, data: { lookPhotoId: null, lookPhotoGoneAt: new Date() } });
    await logEvent(projectId, "look_photo_deleted", { why });

    if (await workDriveHere()) await deletePhotoCopies(projectId);
    else await logEvent(projectId, "photo_copies_wanted", {});
    return { ok: true };
  } catch (error) {
    await logEvent(projectId, "look_photo_delete_failed", { why, error: error instanceof Error ? error.message.slice(0, 300) : "unknown" }).catch(() => {});
    return { ok: false, reason: "error" };
  }
}

async function workDriveHere() {
  try {
    await access(path.join(WORK(), "10_Projects", "5_SayAndKeep"));
    return true;
  } catch {
    return false;
  }
}

/** On the Mac (dev server or worker): delete the photo's copies on the Work drive and on the PC. */
export async function deletePhotoCopies(projectId: string) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true } });
  if (!SAFE_CODE.test(p.code)) throw new Error(`odd project code ${p.code}`);
  const dir = path.join(WORK(), "10_Projects", "5_SayAndKeep", "_ai_runs", p.code, "ref_inputs");
  const names = await readdir(dir).catch(() => [] as string[]);
  const gone: string[] = [];
  // ② background photos: the copies this Mac downloaded to make the video
  const bg = await db.sceneAsset.findMany({ where: { kind: "visual", source: "customer", tool: "background_photo", status: "gone", scene: { scenario: { projectId } } }, select: { filePath: true } });
  for (const a of bg) await removeCachedCopy(a.filePath).catch(() => {});
  for (const n of names) {
    if (!/-face-\d+\.png$/.test(n)) continue; // only face-fix copies of the A5 photo (writeFacePhoto)
    await rm(path.join(dir, n), { force: true });
    gone.push(n);
  }
  // The PC: ComfyUI's input folder keeps every picture it was given. The job runs when the PC is on.
  await sendJob(
    requestName(`${p.code}-photo_gone`),
    [
      `# SayAndKeep: delete the customer's photo copies for ${p.code} (approved video)`,
      `Remove-Item -Path '${COMFY_INPUT_WIN}\\sayandkeep_${p.code}-S*_face_ref_*.png' -Force -ErrorAction SilentlyContinue`,
      `'left: ' + (Get-ChildItem -Path '${COMFY_INPUT_WIN}\\sayandkeep_${p.code}-S*_face_ref_*.png' -ErrorAction SilentlyContinue).Count`,
    ].join("\r\n"),
  );
  await logEvent(projectId, "photo_copies_deleted", { work: gone, pc: "job sent", backgroundCache: bg.length });
  return gone;
}

/** Mac worker: copies the site (Vercel) could not reach. */
export async function photoCopiesWanted() {
  const wanted = await db.event.findMany({ where: { type: "photo_copies_wanted" }, orderBy: { createdAt: "asc" }, select: { projectId: true, createdAt: true } });
  const todo: string[] = [];
  for (const w of wanted) {
    const done = await db.event.findFirst({ where: { projectId: w.projectId, type: "photo_copies_deleted", createdAt: { gt: w.createdAt } }, select: { id: true } });
    if (!done && !todo.includes(w.projectId)) todo.push(w.projectId);
  }
  return todo;
}
