import { Prisma } from "@/generated/prisma/client";
import { db } from "./db";
import { canHide, type DbClient } from "./customer";
import { logEvent } from "./flow";
import { isStoredKey, removeCachedCopy, removeFile } from "./storage";
import { KEEP } from "./keep/rules";
import { isKeepKey, keepRemove } from "./keep/store";

/**
 * Tim 2026-12-15 (DESIGN-고객지우기-진짜삭제-v1): [지우기] really deletes. The story's recordings, words, pictures and
 * files go for good; only the Project row (date, owner, part, money fields), its Payment and its Job rows stay, so the
 * monthly count (keepUsage) and the money records do not change.
 * - eraseStory marks the story (and the unpaid video copies made from it) erased first, so it leaves every screen at
 *   once, then eraseContent deletes the files and rows.
 * - A file that cannot be deleted now (storage down) leaves the rows as they are (they hold the keys) and no
 *   story_erased event; the Mac worker re-runs eraseContent for eraseUnfinished() until it succeeds.
 * - Work-drive, Work-backup and PC copies are the worker's (erase_copies_wanted → eraseCopies → erase_copies_done).
 * Events carry counts only: never the customer's words, never keys.
 */

export const ERASED = "erased";
const CANNOT = "이 이야기를 지울 수 없어요.";
/** Written by the erase itself: kept when the story's other events are deleted (a re-run must still see them). */
const ERASE_EVENTS = ["story_erased", "erase_files_failed", "erase_copies_wanted", "erase_copies_done"];

/**
 * Delete one stored file: keep keys in the keep bucket, everything else through storage.ts. Missing is fine.
 * Keep keys also lose this machine's cached copy (localPath caches them; removeFile does that for the others).
 */
export async function removeStored(key: string): Promise<void> {
  if (!isKeepKey(key)) return removeFile(key);
  await keepRemove(key);
  await removeCachedCopy(key);
}

/** Who may erase what (Global Constraints): the owner; 내 영상 only what canHide allows; 이야기 보관함 only keep parts. */
function allowed(accountId: string, projectId: string, where: "keep" | "my"): Prisma.ProjectWhereInput {
  const base = { id: projectId, accountId, erasedAt: null };
  if (where === "keep") return { ...base, service: KEEP };
  if (where === "my") return { ...base, OR: [{ paidAt: null }, { canceledAt: { not: null } }] };
  throw new Error(CANNOT);
}

/** Mark one project erased (when `where` still matches). The story leaves every screen from here. */
async function mark(where: Prisma.ProjectWhereInput, now: Date): Promise<boolean> {
  const id = where.id as string;
  // one transaction: a crash cannot leave an erased story without hiddenAt (or an unpaid one without stoppedAt), or a
  // video story whose copies nobody was asked to delete
  return db.$transaction(
    async (tx) => {
      const n = await tx.project.updateMany({ where: { ...where, erasedAt: null }, data: { status: ERASED, erasedAt: now } });
      if (!n.count) return false;
      await tx.project.updateMany({ where: { id, hiddenAt: null }, data: { hiddenAt: now } });
      await tx.project.updateMany({ where: { id, paidAt: null, stoppedAt: null }, data: { stoppedAt: now } });
      const p = await tx.project.findUniqueOrThrow({ where: { id }, select: { service: true } });
      if (p.service !== KEEP) await tx.event.create({ data: { projectId: id, type: "erase_copies_wanted", detail: {} } });
      return true;
    },
    { maxWait: 30_000 },
  );
}

/**
 * [지우기] on 이야기 보관함 ("keep") or 내 영상 ("my"). Returns the ids erased: the story first, then its unpaid video
 * copies. Already erased: { erased: [] } (a second tap). Not the owner's or not allowed: throws.
 * A file that could not be deleted does not throw: the story is already gone from the screens and the worker finishes.
 */
export async function eraseStory(accountId: string, projectId: string, where: "keep" | "my"): Promise<{ erased: string[] }> {
  const now = new Date();
  const p = await db.project.findFirst({ where: { id: projectId, accountId }, select: { erasedAt: true, paidAt: true, canceledAt: true, service: true } });
  if (!p) throw new Error(CANNOT);
  if (p.erasedAt) return { erased: [] };
  if (where === "my" ? !canHide(p) : p.service !== KEEP) throw new Error(CANNOT);
  // the same rule again in the write itself, so a second tap or a payment in between cannot slip through
  if (!(await mark(allowed(accountId, projectId, where), now))) {
    const again = await db.project.findUnique({ where: { id: projectId }, select: { erasedAt: true } });
    if (again?.erasedAt) return { erased: [] };
    throw new Error(CANNOT);
  }
  const erased = [projectId];
  // video copies made from this part that are not paid go with it; paid copies are the customer's videos and stay
  const copies = await db.project.findMany({ where: { keepFromId: projectId, accountId, paidAt: null, erasedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true } });
  for (const c of copies) if (await mark({ id: c.id, accountId, paidAt: null }, now)) erased.push(c.id);

  for (const id of erased) {
    try {
      await eraseContent(id);
    } catch (e) {
      // the story is marked erased: the worker re-runs eraseContent (eraseUnfinished)
      console.error(`erase: content of ${id} not finished:`, e instanceof Error ? e.message.slice(0, 200) : "unknown");
    }
  }
  return { erased };
}

/** Folders a key of this story may live in (storage.ts newKey, the clips R2 bucket, the keep bucket). */
const ownKey = (projectId: string) => {
  const folders = new Set([projectId, `r2_${projectId}`, `keep_${projectId}`]);
  return (k: unknown): k is string => typeof k === "string" && isStoredKey(k) && folders.has(k.split("/")[0]);
};

/**
 * Every stored file of one story. Only keys of this story's own folders: Work-drive paths (SceneAsset/Broll made on
 * the PC) and anything else are left to the worker, and another story's files are never touched.
 */
async function storedKeys(projectId: string, client: DbClient): Promise<string[]> {
  const [p, tellings, reads, showings, clips, plans, assets, brolls, yt] = await Promise.all([
    client.project.findUniqueOrThrow({ where: { id: projectId }, select: { autoVideoPath: true, talkCardPath: true, keepPdfKey: true } }),
    client.telling.findMany({ where: { projectId }, select: { audioPath: true } }),
    client.scriptRead.findMany({ where: { projectId }, select: { audioPath: true } }),
    client.showing.findMany({ where: { projectId }, select: { filePath: true } }),
    client.clip.findMany({ where: { projectId }, select: { key: true } }),
    client.editPlan.findMany({ where: { projectId }, select: { draftKey: true, finalKey: true, thumbs: true } }),
    client.sceneAsset.findMany({ where: { scene: { scenario: { projectId } } }, select: { filePath: true } }),
    client.broll.findMany({ where: { projectId }, select: { filePath: true } }),
    client.youtubePack.findUnique({ where: { projectId }, select: { thumbs: true } }),
  ]);
  const all: unknown[] = [
    p.autoVideoPath, p.talkCardPath, p.keepPdfKey,
    ...tellings.map((t) => t.audioPath),
    ...reads.map((r) => r.audioPath),
    ...showings.map((s) => s.filePath),
    ...clips.map((c) => c.key),
    ...plans.flatMap((e) => [e.draftKey, e.finalKey, ...(Array.isArray(e.thumbs) ? e.thumbs.map((t) => (t as { key?: unknown } | null)?.key) : [])]),
    ...assets.map((a) => a.filePath),
    ...brolls.map((b) => b.filePath),
    ...(Array.isArray(yt?.thumbs) ? yt.thumbs : []),
  ];
  return [...new Set(all.filter(ownKey(projectId)))];
}

/** Every row of the story except the Project row, Payment and Job (children before parents), and the text fields. */
async function deleteRows(projectId: string, tx: Prisma.TransactionClient) {
  const byProject = { where: { projectId } };
  const scenario = { scenario: { projectId } };
  await tx.fix.deleteMany({ where: { opinion: { projectId } } });
  await tx.opinion.deleteMany(byProject);
  await tx.draftComment.deleteMany({ where: { draft: { projectId } } });
  await tx.draftParagraph.deleteMany({ where: { draft: { projectId } } });
  await tx.draft.deleteMany(byProject);
  await tx.planItem.deleteMany({ where: { plan: { projectId } } });
  await tx.plan.deleteMany(byProject);
  await tx.scenarioComment.deleteMany({ where: scenario });
  await tx.sceneAsset.deleteMany({ where: { scene: scenario } });
  await tx.scene.deleteMany({ where: scenario });
  await tx.aiJob.deleteMany(byProject);
  await tx.broll.deleteMany(byProject);
  await tx.scenario.deleteMany(byProject);
  await tx.clip.deleteMany(byProject);
  await tx.editPlan.deleteMany(byProject);
  await tx.scriptRead.deleteMany(byProject);
  await tx.telling.deleteMany(byProject);
  await tx.showing.deleteMany(byProject);
  await tx.consent.deleteMany({ where: { participant: { projectId } } });
  await tx.accessLink.deleteMany({ where: { participant: { projectId } } });
  await tx.participant.deleteMany(byProject);
  await tx.projectGuide.deleteMany(byProject);
  await tx.scopeItem.deleteMany(byProject);
  await tx.guideMessage.deleteMany(byProject);
  await tx.followUp.deleteMany(byProject);
  await tx.feedback.deleteMany(byProject);
  await tx.unclearSpot.deleteMany(byProject);
  await tx.textTodo.deleteMany(byProject);
  await tx.youtubePack.deleteMany(byProject);
  await tx.job.updateMany({ where: { projectId, error: { not: null } }, data: { error: null } });
  await tx.project.update({
    where: { id: projectId },
    data: {
      topic: null, lookWords: null, character: null, characterMeta: Prisma.DbNull, videoComment: null, clipAsk: Prisma.DbNull,
      youtubeUrl: null, exportedTo: null, autoVideoPath: null, talkCardPath: null, keepPdfKey: null, lookPhotoId: null, voicePick: null, wantVideo: null,
      pilotNote: "",
    },
  });
  await tx.event.deleteMany({ where: { projectId, type: { notIn: ERASE_EVENTS } } });
}

/** A key appeared while the files were being deleted (a recording still being saved): the rows wait for a re-run. */
class NewFiles extends Error {
  constructor(readonly left: number) {
    super("erase: new files appeared");
  }
}

/**
 * Files, rows and text fields of one project already marked erased. True when everything is done (then story_erased
 * with the number of files). A file that cannot be deleted: the others are deleted, the rows stay (they hold the keys
 * for the re-run), erase_files_failed with how many are left, false. Safe to run again.
 */
export async function eraseContent(projectId: string, remove: (key: string) => Promise<void> = removeStored): Promise<boolean> {
  const p = await db.project.findUnique({ where: { id: projectId }, select: { erasedAt: true } });
  if (!p) throw new Error("erase: no such story");
  if (!p.erasedAt) throw new Error("erase: the story is not marked erased"); // never delete a story that was not erased

  const keys = await storedKeys(projectId, db);
  let left = 0;
  for (let i = 0; i < keys.length; i += 8) {
    const res = await Promise.allSettled(keys.slice(i, i + 8).map((k) => remove(k)));
    left += res.filter((r) => r.status === "rejected").length;
  }
  if (left) {
    await logEvent(projectId, "erase_files_failed", { left });
    return false;
  }

  try {
    await db.$transaction(
      async (tx) => {
        // the worker and the site may finish the same story at once: one at a time, story_erased once
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erase:${projectId}`}))`;
        const gone = new Set(keys);
        const fresh = (await storedKeys(projectId, tx)).filter((k) => !gone.has(k));
        if (fresh.length) throw new NewFiles(fresh.length);
        await deleteRows(projectId, tx);
        if (!(await tx.event.count({ where: { projectId, type: "story_erased" } }))) {
          await tx.event.create({ data: { projectId, type: "story_erased", detail: { files: keys.length } } });
        }
      },
      { maxWait: 30_000, timeout: 120_000 },
    );
  } catch (e) {
    if (!(e instanceof NewFiles)) throw e;
    await logEvent(projectId, "erase_files_failed", { left: e.left });
    return false;
  }
  return true;
}

/**
 * Erased stories whose content is not finished (no story_erased): the Mac worker runs eraseContent for each.
 * By erasedAt, not status: a later status write must not drop a story from this list.
 * minAgeMs: leave out the ones erased just now (the site is still at it).
 */
export async function eraseUnfinished(minAgeMs = 0): Promise<string[]> {
  const rows = await db.project.findMany({
    where: { erasedAt: { not: null, lte: new Date(Date.now() - minAgeMs) }, events: { none: { type: "story_erased" } } },
    orderBy: { erasedAt: "asc" },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** How long the worker leaves a story erased just now: the site is still deleting, a step under way may still write. */
export const ERASE_GRACE_MS = 5 * 60 * 1000;

/**
 * Mac worker: erased stories whose copies on this Mac, the Work drive, its backup and the PC are still to be deleted.
 * minAgeMs: only the ones erased at least this long ago, so a step still running cannot write after the delete.
 */
export async function eraseCopiesWanted(minAgeMs = ERASE_GRACE_MS): Promise<string[]> {
  const rows = await db.event.findMany({
    where: { type: { in: ["erase_copies_wanted", "erase_copies_done"] }, project: { erasedAt: { lte: new Date(Date.now() - minAgeMs) } } },
    orderBy: { createdAt: "asc" },
    select: { projectId: true, type: true },
  });
  const todo = new Set<string>();
  for (const r of rows) {
    if (r.type === "erase_copies_wanted") todo.add(r.projectId);
    else todo.delete(r.projectId);
  }
  return [...todo];
}

/**
 * On the Mac (worker): delete an erased story's copies there, on the Work drive, in its backup and on the PC
 * (storyCopies.ts), then erase_copies_done. Throws when it cannot finish now (no Work or backup drive, the PC still at
 * it, the backup running): run it again later; what is already gone is no error.
 * backupRunning: for tests.
 */
export async function eraseCopies(projectId: string, backupRunning?: () => Promise<boolean>): Promise<void> {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true, createdAt: true, erasedAt: true } });
  if (!p.erasedAt) throw new Error("erase: the story is not marked erased");
  // loaded here: the site's [지우기] imports this file and needs none of it
  const story = { code: p.code, createdAt: p.createdAt, erasedAt: p.erasedAt };
  const { checkCopiesAllowed, deleteBackupCopies, deleteMacCopies, deletePcCopies, deleteWorkCopies } = await import("./storyCopies");
  await checkCopiesAllowed(); // a development database: never the real drives, and nothing half done
  await deleteMacCopies(projectId);
  const { runs, requests, left } = await deleteWorkCopies(story);
  const backup = await deleteBackupCopies(story, backupRunning);
  // not photoGone.ts deletePhotoCopies: it goes by the code alone, and an older story may have had the same code. The
  // face copies (ref_inputs, ComfyUI's input) are among the names storyCopies.ts deletes, with its date guard.
  await deletePcCopies(story);
  await logEvent(projectId, "erase_copies_done", { runs, requests, left, backup, pc: "job sent" });
}
