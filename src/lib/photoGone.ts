import { access } from "node:fs/promises";
import path from "node:path";
import type { Prisma } from "@/generated/prisma/client";
import { ACTIVE } from "./aiGen";
import { db } from "./db";
import { logEvent } from "./flow";
import { PHOTO_KEEP_DAYS } from "./hours";
import { WORK } from "./relay";
import { removeFile } from "./storage";
import { deleteCachedPhotos, deletePcPhotos, deletePhotoFiles } from "./storyCopies";
import { READY } from "./texts";

/**
 * DEC-062 (Tim 2026-12-22): the customer's photos are deleted PHOTO_KEEP_DAYS after the video was handed over
 * (Project.deliveredAt: the "video is ready" text), by the Mac worker (photoTick). Before: at the approval, and only
 * the face and background photos.
 *   1. the stored files: every photo the customer sent (Showing: the face, one it replaced, [사진 넣기]; those rows go),
 *      the ② background photos and the person card made from the face (SceneAsset rows stay as "gone");
 *   2. the copies on this Mac, the Work drive, its backup and the PC (storyCopies.ts).
 * A story being fixed or made again is not "delivered": it waits, and the days count from the new delivery.
 * Not here: ③ 영상·사진 편집 (its originals: clips/tick.ts), the recordings, the drawn pictures and the finished video.
 * Tim's [사진 지금 지우기] deletes the face photo at once (deleteLookPhoto). The site cannot reach the copies: it
 * leaves "photo_copies_wanted" for the worker.
 */

const DAY = 24 * 3600 * 1000;
export const PHOTO_RETRY_MS = 30 * 60 * 1000;
/** Tim is told when a delete is this late (timAlert.ts). */
const LATE_DAYS = 1;

/**
 * Handed over at least `days` ago, and nothing is being made. Not while the "video is ready" text waits for Tim: the
 * customer has not got the video yet (deliveredAt is set when the text is queued, and again when it is sent).
 * A finished story without deliveredAt is never due.
 */
const dueWhere = (days: number): Prisma.ProjectWhereInput => ({
  erasedAt: null,
  videoKind: { not: "clips" },
  status: { in: ["delivered", "done"] },
  deliveredAt: { lte: new Date(Date.now() - days * DAY) },
  aiJobs: { none: { step: { in: ACTIVE } } },
  texts: { none: { kind: { in: READY }, status: "due" } },
});

/** Stories whose photos are to be deleted now: due, and not done since they were handed over. */
export async function photosDue(days = PHOTO_KEEP_DAYS): Promise<string[]> {
  const rows = await db.project.findMany({
    where: dueWhere(days),
    orderBy: { deliveredAt: "asc" },
    select: { id: true, deliveredAt: true, events: { where: { type: "photos_deleted" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } } },
  });
  return rows.filter((p) => !p.events[0] || p.events[0].createdAt < p.deliveredAt!).map((p) => p.id);
}

/** What of one story is deleted (scripts/photo-count.ts counts the same). */
export async function photosOf(projectId: string) {
  const [project, showings, assets] = await Promise.all([
    db.project.findUniqueOrThrow({ where: { id: projectId }, select: { lookPhotoId: true, talkCardPath: true } }),
    db.showing.findMany({ where: { projectId, mime: { startsWith: "image/" } }, select: { id: true, filePath: true } }),
    db.sceneAsset.findMany({
      where: { status: { not: "gone" }, scene: { scenario: { projectId } }, OR: [{ kind: "visual", source: "customer", tool: "background_photo" }, { kind: "card" }] },
      select: { id: true, kind: true, filePath: true },
    }),
  ]);
  return { project, showings, backgrounds: assets.filter((a) => a.kind !== "card"), cards: assets.filter((a) => a.kind === "card") };
}

/** Of a story whose photos are being deleted: what its video was made from ("photos_deleting"). */
type Used = { people?: boolean; scenes?: string[] };

/** The story's row is held until the transaction ends, so deleting and making again never start together. */
const holdStory = (tx: Prisma.TransactionClient, id: string) => tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${id} FOR UPDATE`;

/** Due (asked again here: it may have been reopened) → from now on claimRemake refuses, if the video needs these photos. */
async function claimDelete(projectId: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    await holdStory(tx, projectId);
    const p = await tx.project.findFirst({ where: { id: projectId, ...dueWhere(PHOTO_KEEP_DAYS) }, select: { videoKind: true, talkCardPath: true, lookPhotoId: true } });
    if (!p) return false;
    const photos = (await tx.showing.findMany({ where: { projectId, mime: { startsWith: "image/" } }, select: { id: true } })).map((s) => s.id);
    const inserted = await tx.broll.count({ where: { projectId, kind: "photo", status: "placed", showingId: { in: photos } } });
    const scenes = await tx.scene.findMany({
      where: { scenario: { projectId, status: "approved" } },
      select: { id: true, choice: true, choiceShowingIds: true, assets: { where: { kind: "visual", status: { notIn: ["replaced", "rejected", "gone"] } }, orderBy: { createdAt: "desc" }, take: 1, select: { source: true, tool: true } } },
    });
    const used: Used = {
      people: inserted > 0 || (p.videoKind === "talking" && Boolean(p.talkCardPath || p.lookPhotoId)),
      scenes: scenes
        .filter((s) => (s.assets[0]?.source === "customer" && s.assets[0].tool === "background_photo") || (s.choice === "customer_media" && ((s.choiceShowingIds as string[] | null) ?? []).some((id) => photos.includes(id))))
        .map((s) => s.id),
    };
    await tx.event.create({ data: { projectId, type: "photos_deleting", detail: used } });
    return true;
  });
}

/** Photos the video was made from are deleted (or half deleted): made again it would come out without them. A scene with a newer picture is fine. */
export async function remakeBlocked(projectId: string, tx: Prisma.TransactionClient = db): Promise<boolean> {
  if (faceGone(await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { videoKind: true, talkCardPath: true, lookPhotoId: true, lookPhotoGoneAt: true } }))) return true;
  for (const e of await tx.event.findMany({ where: { projectId, type: "photos_deleting" }, select: { detail: true, createdAt: true } })) {
    const used = e.detail as Used;
    if (used.people) return true;
    for (const sceneId of used.scenes ?? [])
      if (!(await tx.sceneAsset.count({ where: { sceneId, kind: "visual", status: "ok", createdAt: { gt: e.createdAt } } }))) return true;
  }
  return false;
}

/** Tim's [지금 자료로 다시 편집]: the story is now "video_rendering". False: it already is, or its photos are gone. */
export async function claimRemake(projectId: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    await holdStory(tx, projectId);
    if (await remakeBlocked(projectId, tx)) return false;
    return (await tx.project.updateMany({ where: { id: projectId, status: { not: "video_rendering" } }, data: { status: "video_rendering" } })).count > 0;
  });
}

/**
 * Delete the stored photos of a story that is due. A file that cannot be deleted throws and keeps its row, so the next
 * run tries it again; "photos_deleted" is written only when all are gone.
 */
export async function deletePhotos(projectId: string): Promise<boolean> {
  if (!(await claimDelete(projectId))) return false;
  const { project, showings, backgrounds, cards } = await photosOf(projectId);
  for (const s of showings) {
    await removeFile(s.filePath);
    await db.showing.deleteMany({ where: { id: s.id } });
  }
  for (const a of [...backgrounds, ...cards]) {
    await removeFile(a.filePath);
    await db.sceneAsset.updateMany({ where: { id: a.id }, data: { status: "gone" } });
  }
  if (project.talkCardPath) await removeFile(project.talkCardPath);
  const face = project.lookPhotoId || project.talkCardPath;
  await db.$transaction([
    db.project.update({ where: { id: projectId }, data: { lookPhotoId: null, talkCardPath: null, ...(face ? { lookPhotoGoneAt: new Date() } : {}) } }),
    db.event.create({ data: { projectId, type: "photo_copies_wanted", detail: { all: true } } }),
    db.event.create({ data: { projectId, type: "photos_deleted", detail: { photos: showings.length, backgrounds: backgrounds.length, cards: cards.length } } }),
  ]);
  return true;
}

/** Tim's [사진 지금 지우기]: the face photo, at once. Returns why not when it cannot be done now. Never throws. */
export async function deleteLookPhoto(projectId: string, why: "tim"): Promise<{ ok: boolean; reason?: string }> {
  try {
    const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
    if (!p.lookPhotoId) return { ok: false, reason: "no_photo" };
    // A face fix still running, or the video being put together, would fail without the photo.
    const busy = p.status === "video_rendering" || (await db.aiJob.count({ where: { projectId, step: { in: ACTIVE } } })) > 0;
    if (busy) return { ok: false, reason: "busy" };

    const photo = await db.showing.findFirst({ where: { id: p.lookPhotoId, projectId } });
    if (photo) {
      await removeFile(photo.filePath);
      await db.showing.delete({ where: { id: photo.id } });
    }
    await db.project.update({ where: { id: projectId }, data: { lookPhotoId: null, lookPhotoGoneAt: new Date() } });
    await logEvent(projectId, "look_photo_deleted", { why });
    await logEvent(projectId, "photo_copies_wanted", {});
  } catch (error) {
    await logEvent(projectId, "look_photo_delete_failed", { why, error: error instanceof Error ? error.message.slice(0, 300) : "unknown" }).catch(() => {});
    return { ok: false, reason: "error" };
  }
  // on the Mac the copies go at once; on Vercel, or when a drive is away, the worker does it
  if (await workDriveHere()) await deletePhotoCopies(projectId, { all: false }).catch(() => {});
  return { ok: true };
}

async function workDriveHere() {
  try {
    await access(path.join(WORK(), "10_Projects", "5_SayAndKeep"));
    return true;
  } catch {
    return false;
  }
}

/**
 * On the Mac: delete the photos' copies there, on the Work drive, in its backup and on the PC. all: every photo (the
 * days are over); otherwise only the face photo's. Throws when a drive is away or the backup is running: again later.
 */
export async function deletePhotoCopies(projectId: string, { all, backupRunning }: { all: boolean; backupRunning?: () => Promise<boolean> }) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true, createdAt: true } });
  const story = { code: p.code, createdAt: p.createdAt, until: new Date() };
  let cardRuns: string[] = [];
  let packages: { dir: string; shots: number[] }[] = [];
  if (all) {
    const [cards, exported, backgrounds] = await Promise.all([
      db.aiJob.findMany({ where: { projectId, kind: "card" }, select: { runs: true } }),
      db.event.findMany({ where: { projectId, type: "package_exported" }, select: { detail: true } }),
      db.sceneAsset.findMany({ where: { source: "customer", tool: "background_photo", scene: { scenario: { projectId } } }, select: { scene: { select: { order: true } } } }),
    ]);
    cardRuns = cards.flatMap((j) => j.runs.split(",")).filter(Boolean);
    const shots = [...new Set(backgrounds.map((a) => a.scene.order + 1))];
    packages = exported.flatMap((e) => ((e.detail as { dir?: string } | null)?.dir ? [{ dir: (e.detail as { dir: string }).dir, shots }] : []));
  }
  await deleteCachedPhotos(projectId);
  const files = await deletePhotoFiles(story, { all, cardRuns, packages }, backupRunning);
  await deletePcPhotos(story, { all, card: cardRuns.length > 0 });
  await logEvent(projectId, "photo_copies_deleted", { all, ...files, pc: "job sent" });
  return files;
}

/** Copies still to be deleted, oldest first. */
export async function photoCopiesWanted(): Promise<{ projectId: string; all: boolean; since: Date }[]> {
  const rows = await db.event.findMany({
    where: { type: { in: ["photo_copies_wanted", "photo_copies_deleted"] }, project: { erasedAt: null } },
    orderBy: { createdAt: "asc" },
    select: { projectId: true, type: true, detail: true, createdAt: true },
  });
  const todo = new Map<string, { all: boolean; since: Date }>();
  for (const r of rows) {
    if (r.type === "photo_copies_deleted") todo.delete(r.projectId);
    else {
      const was = todo.get(r.projectId);
      todo.set(r.projectId, { all: was?.all || (r.detail as { all?: boolean } | null)?.all === true, since: was?.since ?? r.createdAt });
    }
  }
  return [...todo].map(([projectId, x]) => ({ projectId, ...x }));
}

const tried = new Map<string, number>(); // photos:<id> | copies:<id> → when this worker last failed

/** Mac worker, about every 10 minutes (each run asks the database). One story's failure never stops the next. only, backupRunning and retryMs: for tests. */
export async function photoTick(log: (line: string) => void, { only, backupRunning, retryMs = PHOTO_RETRY_MS }: { only?: string[]; backupRunning?: () => Promise<boolean>; retryMs?: number } = {}) {
  const run = async (kind: "photos" | "copies", projectId: string, job: () => Promise<unknown>, done: string) => {
    const key = `${kind}:${projectId}`;
    if ((only && !only.includes(projectId)) || Date.now() - (tried.get(key) ?? 0) < retryMs) return;
    try {
      if ((await job()) !== false) log(`${done} ${projectId}`);
      tried.delete(key);
    } catch (e) {
      tried.set(key, Date.now());
      log(`${done} 오류 ${projectId}: ${e instanceof Error ? e.message : e} (30분 뒤 다시)`);
    }
  };
  for (const id of await photosDue()) await run("photos", id, () => deletePhotos(id), `완성 ${PHOTO_KEEP_DAYS}일 뒤 사진 지움`);
  const wanted = await photoCopiesWanted();
  if (!wanted.length) return;
  // a video being put together reads the pictures kept on this Mac: its copies wait
  const busy = await db.project.findMany({ where: { id: { in: wanted.map((c) => c.projectId) }, OR: [{ status: "video_rendering" }, { aiJobs: { some: { step: { in: ACTIVE } } } }] }, select: { id: true } });
  for (const c of wanted.filter((c) => !busy.some((b) => b.id === c.projectId))) await run("copies", c.projectId, () => deletePhotoCopies(c.projectId, { all: c.all, backupRunning }), "사진 사본 지움");
}

/** Stories whose photos or copies should have been gone a day ago (a drive away, the storage down): Tim is told once. */
export async function photosLate(): Promise<string[]> {
  const before = new Date(Date.now() - LATE_DAYS * DAY);
  const copies = (await photoCopiesWanted()).filter((c) => c.since < before).map((c) => c.projectId);
  return [...new Set([...(await photosDue(PHOTO_KEEP_DAYS + LATE_DAYS)), ...copies])];
}

/** The face of a 말하는 영상 is deleted: put together again, the video would have no person in it. */
const faceGone = (p: { videoKind: string; talkCardPath: string | null; lookPhotoId: string | null; lookPhotoGoneAt: Date | null }) =>
  p.videoKind === "talking" && !p.talkCardPath && !p.lookPhotoId && p.lookPhotoGoneAt !== null;
