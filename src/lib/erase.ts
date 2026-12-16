import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { db } from "./db";
import { canHide, lockKeepVideos, NO_REFUND, type DbClient } from "./customer";
import { logEvent } from "./flow";
import { isStoredKey, removeCachedCopy, removeFile } from "./storage";
import { KEEP } from "./keep/rules";
import { isKeepKey, keepFiles, keepRemove, KEEP_PREFIX } from "./keep/store";

/**
 * Tim 2026-12-15 (DESIGN-고객지우기-진짜삭제-v1): [지우기] really deletes. The story's recordings, words, pictures and
 * files go for good; only the Project row (date, owner, part, money fields), its Payment and its Job rows stay, so the
 * monthly count (keepUsage) and the money records do not change.
 * - eraseStory marks the story (and the unpaid video copies made from it) erased first, so it leaves every screen at
 *   once, then eraseContent deletes the files and rows.
 * - A file that cannot be deleted now (storage down) leaves the rows as they are (they hold the keys) and no
 *   story_erased event; the Mac worker re-runs eraseContent for eraseUnfinished() until it succeeds.
 * - Work-drive, Work-backup and PC copies are the worker's (erase_copies_wanted → eraseCopies → erase_copies_done).
 * - A payment still open is canceled with the story (its Stripe page is closed when possible); money that arrives all the
 *   same is stripe.ts settleSession's: recorded, nothing is made, Tim refunds it.
 * Events carry counts only (and a short hash per file that failed): never the customer's words, never keys.
 */

export const ERASED = "erased";
const CANNOT = "이 이야기를 지울 수 없어요.";
/** Written by the erase itself: kept when the story's other events are deleted (a re-run must still see them). */
const ERASE_EVENTS = ["story_erased", "erase_files_failed", "erase_copies_wanted", "erase_copies_done", "tim_alert_erase", "paid_after_erase", "tim_alert_refund"];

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
  if (where === "my") return { ...base, OR: [{ paidAt: null }, { canceledAt: { not: null } }, { status: { in: NO_REFUND } }] };
  throw new Error(CANNOT);
}

/**
 * Mark one project erased (when `where` still matches). The story leaves every screen from here. Inside eraseStory's
 * transaction: a crash cannot leave an erased story without hiddenAt (or an unpaid one without stoppedAt), with a payment
 * still open, or a video story whose copies nobody was asked to delete.
 */
async function mark(where: Prisma.ProjectWhereInput, now: Date, tx: Prisma.TransactionClient): Promise<boolean> {
  const id = where.id as string;
  const n = await tx.project.updateMany({ where: { ...where, erasedAt: null }, data: { status: ERASED, erasedAt: now } });
  if (!n.count) return false;
  await tx.project.updateMany({ where: { id, hiddenAt: null }, data: { hiddenAt: now } });
  await tx.project.updateMany({ where: { id, paidAt: null, stoppedAt: null }, data: { stoppedAt: now } });
  await tx.payment.updateMany({ where: { status: "pending", OR: [{ projectId: id }, { addonFor: id }] }, data: { status: "canceled" } });
  const p = await tx.project.findUniqueOrThrow({ where: { id }, select: { service: true } });
  if (p.service !== KEEP) await tx.event.create({ data: { projectId: id, type: "erase_copies_wanted", detail: {} } });
  return true;
}

/** Close the Stripe pages still open for these stories. Best effort: money that arrives all the same is settleSession's. */
async function closeCheckouts(ids: string[]) {
  try {
    const open = await db.payment.findMany({
      where: { status: "canceled", provider: "stripe", providerRef: { startsWith: "cs_" }, OR: [{ projectId: { in: ids } }, { addonFor: { in: ids } }] },
      select: { providerRef: true },
    });
    if (!open.length) return;
    const { expireCheckout } = await import("./stripe"); // loaded here: the Mac worker imports this file and needs none of it
    // Stripe not answering must not hold up the erase: 5 seconds at most
    await Promise.race([Promise.all(open.map((x) => expireCheckout(x.providerRef!))), new Promise((done) => setTimeout(done, 5000).unref())]);
  } catch (e) {
    console.error("erase: checkout not closed:", e instanceof Error ? e.name : "unknown");
  }
}

/**
 * [지우기] on 이야기 보관함 ("keep") or 내 영상 ("my"). Returns the ids erased: the story first, then its unpaid video
 * copies. Already erased: { erased: [] } (a second tap). Not the owner's or not allowed: throws.
 * A file that could not be deleted does not throw: the story is already gone from the screens and the worker finishes.
 */
export async function eraseStory(accountId: string, projectId: string, where: "keep" | "my"): Promise<{ erased: string[] }> {
  const now = new Date();
  const p = await db.project.findFirst({ where: { id: projectId, accountId }, select: { erasedAt: true, paidAt: true, canceledAt: true, service: true, status: true } });
  if (!p) throw new Error(CANNOT);
  if (p.erasedAt) return { erased: [] };
  if (where === "my" ? !canHide(p) : p.service !== KEEP) throw new Error(CANNOT);
  const erased: string[] = [];
  await db.$transaction(
    async (tx) => {
      await lockKeepVideos(accountId, tx); // a video copy being made from this part is finished first (and found below)
      // the same rule again in the write itself, so a second tap or a payment in between cannot slip through
      if (!(await mark(allowed(accountId, projectId, where), now, tx))) return;
      erased.push(projectId);
      // video copies made from this part that are not paid go with it; paid copies are the customer's videos and stay
      const copies = await tx.project.findMany({ where: { keepFromId: projectId, accountId, paidAt: null, erasedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true } });
      for (const c of copies) if (await mark({ id: c.id, accountId, paidAt: null }, now, tx)) erased.push(c.id);
    },
    { maxWait: 30_000, timeout: 60_000 },
  );
  if (!erased.length) {
    const again = await db.project.findUnique({ where: { id: projectId }, select: { erasedAt: true } });
    if (again?.erasedAt) return { erased: [] };
    throw new Error(CANNOT);
  }
  await closeCheckouts(erased);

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

/**
 * A kept part's files that no row names: the PDF of every earlier text (keep/story.ts makeKeepPdf writes
 * story-v<draft version>.pdf and the row keeps only the last), and what is in its own folder (a recording uploaded and
 * never registered). `found` is what the list showed; the PDFs are deleted by name even when the list cannot be read.
 */
async function keepLeftovers(projectId: string): Promise<{ pdfs: string[]; found: string[] }> {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { service: true } });
  if (p.service !== KEEP) return { pdfs: [], found: [] };
  const last = await db.draft.aggregate({ where: { projectId }, _max: { version: true } });
  const pdfs = Array.from({ length: last._max.version ?? 0 }, (_, i) => `${KEEP_PREFIX}${projectId}/story-v${i + 1}.pdf`);
  let found: string[] = [];
  try {
    found = (await keepFiles(projectId)).filter(ownKey(projectId));
  } catch (e) {
    console.error("erase: the keep folder could not be listed:", reason(e)); // the key may not allow it: the rest is still deleted
  }
  return { pdfs, found };
}

/** Why a file could not be deleted, as a code only (a message may hold the key). */
const reason = (e: unknown) => String((e as { code?: unknown })?.code ?? (e as { name?: unknown })?.name ?? "unknown").replace(/[^\w.-]/g, "").slice(0, 40);

type Failed = { key: string; why: string };

/** erase_files_failed, once per file and reason: a file that always fails must not add an event on every run. */
async function logFailed(projectId: string, failed: Failed[]) {
  const before = await db.event.findMany({ where: { projectId, type: "erase_files_failed" }, select: { detail: true } });
  const known = new Set(before.flatMap((e) => ((e.detail as { files?: { f: string; why: string }[] } | null)?.files ?? []).map((x) => `${x.f}:${x.why}`)));
  const files = failed
    .map((x) => ({ f: createHash("sha256").update(x.key).digest("hex").slice(0, 12), why: x.why }))
    .filter((x) => !known.has(`${x.f}:${x.why}`));
  if (files.length) await logEvent(projectId, "erase_files_failed", { left: failed.length, files });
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
      status: ERASED, // a step that was under way may have written its own
      topic: null, lookWords: null, character: null, characterMeta: Prisma.DbNull, videoComment: null, clipAsk: Prisma.DbNull,
      youtubeUrl: null, exportedTo: null, autoVideoPath: null, talkCardPath: null, keepPdfKey: null, lookPhotoId: null, voicePick: null, wantVideo: null,
      pilotNote: "",
    },
  });
  await tx.event.deleteMany({ where: { projectId, type: { notIn: ERASE_EVENTS } } });
}

/** A key appeared while the files were being deleted (a recording still being saved): the rows wait for a re-run. */
class NewFiles extends Error {
  constructor(readonly keys: string[]) {
    super("erase: new files appeared");
  }
}

/**
 * Files, rows and text fields of one project already marked erased. True when everything is done (then story_erased
 * with the number of files). A file that cannot be deleted: the others are deleted, the rows stay (they hold the keys
 * for the re-run), erase_files_failed (once per file and reason) with how many are left, false. Safe to run again.
 */
export async function eraseContent(projectId: string, remove: (key: string) => Promise<void> = removeStored): Promise<boolean> {
  const p = await db.project.findUnique({ where: { id: projectId }, select: { erasedAt: true } });
  if (!p) throw new Error("erase: no such story");
  if (!p.erasedAt) throw new Error("erase: the story is not marked erased"); // never delete a story that was not erased

  const { pdfs, found } = await keepLeftovers(projectId);
  const stored = [...new Set([...(await storedKeys(projectId, db)), ...found])];
  const keys = [...new Set([...stored, ...pdfs])];
  const failed: Failed[] = [];
  for (let i = 0; i < keys.length; i += 8) {
    const some = keys.slice(i, i + 8);
    const res = await Promise.allSettled(some.map((k) => remove(k)));
    res.forEach((r, n) => r.status === "rejected" && failed.push({ key: some[n], why: reason(r.reason) }));
  }
  if (failed.length) {
    await logFailed(projectId, failed);
    return false;
  }

  try {
    await db.$transaction(
      async (tx) => {
        // the worker and the site may finish the same story at once: one at a time, story_erased once
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erase:${projectId}`}))`;
        const gone = new Set(keys);
        const fresh = (await storedKeys(projectId, tx)).filter((k) => !gone.has(k));
        if (fresh.length) throw new NewFiles(fresh);
        await deleteRows(projectId, tx);
        if (!(await tx.event.count({ where: { projectId, type: "story_erased" } }))) {
          await tx.event.create({ data: { projectId, type: "story_erased", detail: { files: stored.length } } });
        }
      },
      { maxWait: 30_000, timeout: 120_000 },
    );
  } catch (e) {
    if (!(e instanceof NewFiles)) throw e;
    await logFailed(projectId, e.keys.map((key) => ({ key, why: "new" })));
    return false;
  }
  return true;
}

/**
 * Something of the story is there (again): what deleteRows deletes or empties. Work that was running during the erase may
 * write after it; everything listed here is cleared by the next eraseContent, so a finished erase is not returned again.
 */
const CONTENT: Prisma.ProjectWhereInput[] = [
  { NOT: { status: ERASED } },
  { drafts: { some: {} } }, { plans: { some: {} } }, { scenarios: { some: {} } }, { aiJobs: { some: {} } }, { brolls: { some: {} } },
  { clips: { some: {} } }, { editPlans: { some: {} } }, { scriptReads: { some: {} } }, { tellings: { some: {} } }, { showings: { some: {} } },
  { participants: { some: {} } }, { guide: { isNot: null } }, { scope: { some: {} } }, { messages: { some: {} } }, { followUps: { some: {} } },
  { feedback: { some: {} } }, { opinions: { some: {} } }, { unclear: { some: {} } }, { texts: { some: {} } }, { youtube: { isNot: null } },
  { events: { some: { type: { notIn: ERASE_EVENTS } } } }, { jobs: { some: { error: { not: null } } } },
  ...(["topic", "lookWords", "character", "videoComment", "youtubeUrl", "exportedTo", "autoVideoPath", "talkCardPath", "keepPdfKey", "lookPhotoId", "voicePick", "wantVideo"] as const).map(
    (f) => ({ [f]: { not: null } }),
  ),
  { NOT: { characterMeta: { equals: Prisma.DbNull } } }, { NOT: { clipAsk: { equals: Prisma.DbNull } } }, { NOT: { pilotNote: "" } },
];

/**
 * Erased stories whose content is not finished (no story_erased), or has come back (CONTENT): the Mac worker runs
 * eraseContent for each. By erasedAt, not status: a later status write must not drop a story from this list.
 * minAgeMs: leave out the ones erased just now (the site is still at it).
 */
export async function eraseUnfinished(minAgeMs = 0): Promise<string[]> {
  const rows = await db.project.findMany({
    where: { erasedAt: { not: null, lte: new Date(Date.now() - minAgeMs) }, OR: [{ events: { none: { type: "story_erased" } } }, ...CONTENT] },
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

/** An erase that is not finished after this long: Tim is told, once (timAlert.ts). */
const ERASE_LATE_MS = 24 * 3600 * 1000;

/** Stories erased over 24 hours ago with files, rows or copies still left (not words that just came back: those go at the next run). */
export async function eraseLate(): Promise<string[]> {
  const late = { lte: new Date(Date.now() - ERASE_LATE_MS) };
  const rows = await db.project.findMany({ where: { erasedAt: late, events: { none: { type: "story_erased" } } }, select: { id: true } });
  // finished once, then files that came late and cannot be deleted
  const again = await db.project.findMany({ where: { erasedAt: late, AND: [{ events: { some: { type: "story_erased" } } }, { events: { some: { type: "erase_files_failed", createdAt: late } } }] }, select: { id: true } });
  const open = again.length ? new Set(await eraseUnfinished(ERASE_LATE_MS)) : new Set<string>();
  return [...new Set([...rows, ...again.filter((p) => open.has(p.id))].map((p) => p.id).concat(await eraseCopiesWanted(ERASE_LATE_MS)))];
}

/** Worker: a failed erase is tried again after this long. */
export const ERASE_RETRY_MS = 30 * 60 * 1000;
const tried = new Map<string, number>(); // content:<id> | copies:<id> → when this worker last tried

/**
 * Mac worker: finish what the site could not, then the copies on this Mac, Work, its backup and the PC. One story's
 * failure never stops the next. only and backupRunning: for tests.
 */
export async function eraseTick(log: (line: string) => void, { only, backupRunning }: { only?: string[]; backupRunning?: () => Promise<boolean> } = {}) {
  const due = (key: string) => Date.now() - (tried.get(key) ?? 0) >= ERASE_RETRY_MS;
  const mine = (id: string) => !only || only.includes(id);
  for (const projectId of (await eraseUnfinished(ERASE_GRACE_MS)).filter(mine)) {
    if (!due(`content:${projectId}`)) continue;
    tried.set(`content:${projectId}`, Date.now());
    await eraseContent(projectId)
      .then((ok) => log(ok ? `지우기 마저 끝 ${projectId}` : `지우기: 파일이 남음 ${projectId} (30분 뒤 다시)`))
      .catch((e) => log(`지우기 오류 ${projectId}: ${e instanceof Error ? e.message : e} (30분 뒤 다시)`));
  }
  const copies = (await eraseCopiesWanted()).filter(mine);
  // the rows first: while they are there, the AI jobs could still make new copies
  const unfinished = copies.length ? new Set(await eraseUnfinished()) : new Set<string>();
  for (const projectId of copies) {
    if (unfinished.has(projectId) || !due(`copies:${projectId}`)) continue;
    tried.set(`copies:${projectId}`, Date.now());
    await eraseCopies(projectId, backupRunning)
      .then(() => log(`지운 이야기 사본 지움 ${projectId} (PC 일 보냄)`))
      .catch((e) => log(`지운 이야기 사본 지우기 오류 ${projectId}: ${e instanceof Error ? e.message : e} (30분 뒤 다시)`));
  }
}
