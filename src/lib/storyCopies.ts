import { execFile } from "node:child_process";
import { access, lstat, readdir, realpath, rm, rmdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { isRemoteDb } from "./keep/store";
import { COMFY_INPUT_WIN, WORK, WORK_DRIVE, requestName, sendJob } from "./relay";
import { workDirPath } from "./clips/media";

/**
 * The copies of an erased story outside the site's storage (erase.ts eraseCopies, on the Mac only). Its rows are gone,
 * so they are found by Project.id and Project.code alone:
 *   - this Mac: the clips work folder and the cached stored files (by id);
 *   - the Work drive: the AI runs (_ai_runs/<CODE>) and the relay's and the PC jobs' files (sayandkeep-…-<CODE>-S…);
 *   - the Work drive's backup (backup_work.sh): the same files in its mirror and in every dated history folder;
 *   - the PC: ComfyUI's input (sayandkeep_<CODE>-S…) and output (SayAndKeep\<CODE>\<CODE>-S…).
 * Codes are counted per database ("C20"), so the development site's stories and older ones share codes with the
 * customers' on the same drive. Two rules keep other files safe: only the exact name shapes our own code writes, and
 * nothing from before this story was made or from long after it was erased. Everything else in the folders stays
 * (counted in `left`).
 * And a worker on a development database never deletes on the real drives or the PC (refuseRealDrives): it needs
 * WORK_ROOT and WORK_BACKUP_ROOT set to other folders.
 * Not here: the export packages (a folder name Tim types; erase.ts cleared exportedTo) and _library, _tests, _design.
 */

const SAFE = /^[A-Za-z0-9_-]+$/; // as photoGone.ts
const COMFY_OUTPUT_WIN = COMFY_INPUT_WIN.replace(/input$/, "output");
const SLACK_MS = 60_000; // request names carry whole seconds; the PC has its own clock
const AFTER_MS = 2 * 3600 * 1000; // what a step under way at the erase may still have written
const IN_FLIGHT_MS = 2 * 3600 * 1000; // longer than any step: a file left in running/ after this is a leftover

/** What the deletes go by. erasedAt is needed: without an end, a later story with the same code would lose its files. */
export type ErasedStory = { code: string; createdAt: Date; erasedAt: Date };

/** The time this story's files can have: nothing outside it is touched. */
const timesOf = (story: ErasedStory) => ({ since: story.createdAt.getTime() - SLACK_MS, until: story.erasedAt.getTime() + AFTER_MS });

/** Where backup_work.sh keeps Work_Backup/ (the mirror) and Work_Backup_History/<YYYY-MM-DD>/ (30 days). */
const BACKUP_DRIVE = "/Volumes/Vlog-1/Back UP";
const BACKUP_ROOT = () => process.env.WORK_BACKUP_ROOT || BACKUP_DRIVE;

/**
 * A development database has the same codes as the customers': its erases may not touch the real drives. True unless
 * the database is remote, or `root` (the environment's) is set to a folder outside both drives. The names are compared
 * without case, as the drives do.
 */
export function realDriveRefused(databaseUrl: string | undefined, root: string | undefined): boolean {
  if (isRemoteDb(databaseUrl)) return false;
  if (!root) return true;
  const dir = path.resolve(root).toLowerCase() + path.sep;
  return [WORK_DRIVE, BACKUP_DRIVE].some((drive) => dir.startsWith(drive.toLowerCase() + path.sep));
}

/** Throws when this database's erases may not delete there. The PC's job goes by WORK_ROOT (its inbox is on Work). */
async function refuseRealDrives(...names: ("WORK_ROOT" | "WORK_BACKUP_ROOT")[]) {
  for (const name of names) {
    const root = process.env[name];
    const real = root && (await realpath(root).catch(() => root)); // a link to the real drive is the real drive
    for (const r of [root, real]) {
      if (realDriveRefused(process.env.DATABASE_URL, r)) throw new Error(`a development database may not delete on the real drives: set ${name} to another folder`);
    }
  }
}

/** Before the first delete of an erase (erase.ts eraseCopies), so that nothing is half done. */
export const checkCopiesAllowed = () => refuseRealDrives("WORK_ROOT", "WORK_BACKUP_ROOT");

const listDir = async (dir: string) => {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e; // a drive that cannot be read is not an empty folder
  }
};

/** This Mac: the clips work folder and the cached copies of stored files. Folders named exactly by the story's id. */
export async function deleteMacCopies(projectId: string) {
  if (!SAFE.test(projectId)) throw new Error("odd project id");
  const cache = process.env.FILE_CACHE_DIR || path.join(os.tmpdir(), "sayandkeep-files");
  for (const dir of [workDirPath(projectId), ...["", "r2_", "keep_"].map((p) => path.join(cache, p + projectId))]) {
    await rm(dir, { recursive: true, force: true });
  }
}

/** When a request was named (relay.ts requestName: this Mac's local time). */
const stampMs = (day: string, time: string) =>
  new Date(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8), +time.slice(0, 2), +time.slice(2, 4), +time.slice(4, 6)).getTime();

/** Is `base`/…parts a real folder all the way down? A link on the way is not followed. */
async function realDir(base: string, ...parts: string[]): Promise<boolean> {
  let dir = base;
  for (const part of ["", ...parts]) {
    dir = path.join(dir, part);
    try {
      if (!(await lstat(dir)).isDirectory()) return false;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw e;
    }
  }
  return true;
}

/**
 * This story's files under one folder laid out as the Work drive: the drive itself, or (`backup`) a copy of it.
 * In a backup nothing runs (a file in running/ is only a copy), no link is followed, and the "._<name>" companions
 * macOS writes on that drive go too: the same exact name and time after the "._". They are not counted.
 */
async function deleteFrom(base: string, story: ErasedStory, backup: boolean) {
  const { code } = story;
  if (!SAFE.test(code)) throw new Error("odd project code");
  const { since, until } = timesOf(story);
  const mine = (at: number | null): at is number => at !== null && at >= since && at <= until;
  const list = async (...parts: string[]) => (!backup || (await realDir(base, ...parts)) ? listDir(path.join(base, ...parts)) : []);
  const isCompanion = (name: string) => backup && name.startsWith("._");
  const nameOf = (name: string) => (isCompanion(name) ? name.slice(2) : name);
  // SAFE: nothing in the code needs escaping. After it always comes "-S<number>" and then "-": C1 is never C10.
  const request = `sayandkeep-(\\d{8})-(\\d{6})-${code}-(?:S\\d+-[a-z0-9_]+|warm)-[a-z0-9]{0,4}`;
  const requestFile = new RegExp(`^${request}(?:_files|(?:\\.(?:json|ps1|log|part|interrupted))+)$`);
  const runFolder = new RegExp(`^(?:\\d{8}|run)_${request}$`);
  const inputFile = new RegExp(`^${code}-S\\d+-(?:face-|p\\d+-)?(\\d{13})\\.(?:png|wav)$`);
  const madeAt = (re: RegExp, name: string) => {
    const m = name.match(re);
    return m ? stampMs(m[1], m[2]) : null;
  };
  const drop = (...parts: string[]) => rm(path.join(base, ...parts), { recursive: true, force: true });
  /** Remove a folder, only when empty (then its companion as well). */
  const dropEmpty = async (parent: string[], name: string) => {
    const gone = await rmdir(path.join(base, ...parent, name)).then(() => true, () => false);
    if (gone && backup) await drop(...parent, `._${name}`);
  };

  // 1. the relay's and the PC jobs' folders (shared by every AI: only our own request names with this code)
  let requests = 0;
  let busy = false;
  const boxes = [["30_Workflows", "Relay"], ["30_Workflows", "Jobs"]];
  for (const sub of ["inbox", "running", "done", "out"]) {
    for (const box of boxes) {
      for (const e of await list(...box, sub)) {
        const at = madeAt(requestFile, nameOf(e.name));
        if (!mine(at)) continue;
        if (sub === "running" && !backup) {
          const { mtimeMs } = await stat(path.join(base, ...box, sub, e.name)).catch(() => ({ mtimeMs: 0 }));
          if (Date.now() - Math.max(at, mtimeMs) < IN_FLIGHT_MS) {
            busy = true;
            continue;
          }
        }
        await drop(...box, sub, e.name);
        if (!isCompanion(e.name)) requests++;
      }
    }
  }

  // 2. the archive of the AI runs and the pictures and voices given to them
  let runs = 0;
  let left = 0;
  const root = ["10_Projects", "5_SayAndKeep", "_ai_runs"];
  // the name as it is on the disk (the drive may not tell C1 from c1)
  if ((await list(...root)).some((e) => e.name === code && e.isDirectory())) {
    const dir = [...root, code];
    for (const e of await list(...dir)) {
      if (e.isDirectory() && /^(?:clip|edit|ref|talk)_inputs$/.test(e.name)) {
        for (const f of await list(...dir, e.name)) {
          const at = Number(nameOf(f.name).match(inputFile)?.[1] ?? 0);
          if (mine(at)) {
            await drop(...dir, e.name, f.name);
            if (!isCompanion(f.name)) runs++;
          } else if (!isCompanion(f.name)) left++;
        }
        await dropEmpty(dir, e.name);
        continue;
      }
      const at = madeAt(runFolder, nameOf(e.name));
      if (mine(at)) {
        await drop(...dir, e.name);
        if (!isCompanion(e.name)) runs++;
      } else if (!isCompanion(e.name)) left++;
    }
    await dropEmpty(root, code);
  }
  return { runs, requests, left, busy };
}

/**
 * The Work drive. Throws when the drive is not here, or while the relay or the PC still works on this story (its
 * result would come after us): the worker tries again later. The pending requests are taken out first.
 */
export async function deleteWorkCopies(story: ErasedStory) {
  await refuseRealDrives("WORK_ROOT");
  if (!SAFE.test(story.code)) throw new Error("odd project code");
  await access(path.join(WORK(), "10_Projects", "5_SayAndKeep")).catch(() => {
    throw new Error("the Work drive is not here");
  });
  const { busy, ...counts } = await deleteFrom(WORK(), story, false);
  if (busy) throw new Error("the PC is still working on this story");
  return counts;
}

/** In a list of command lines: the backup script, or its rsync still going without it. */
export const backupInPs = (ps: string) => ps.split("\n").some((l) => l.includes("backup_work.sh") || (l.includes("rsync") && l.includes("Work_Backup")));

/** Is the Work drive's backup running on this Mac now? Throws when that cannot be found out. */
export async function isBackupRunning(): Promise<boolean> {
  const { stdout } = await promisify(execFile)("/bin/ps", ["-axww", "-o", "command="], { maxBuffer: 64 * 1024 * 1024 });
  return backupInPs(stdout);
}

/**
 * The Work drive's backup, after deleteWorkCopies (or the next backup would bring the files back). Throws when the
 * backup drive is not here (or has no mirror of our folder, or no history) or the backup is running (it moves files from the mirror to the history while we look):
 * the worker tries again later. The mirror goes first, as that is the way the files move.
 */
export async function deleteBackupCopies(story: ErasedStory, running: () => Promise<boolean> = isBackupRunning) {
  await refuseRealDrives("WORK_BACKUP_ROOT");
  if (!SAFE.test(story.code)) throw new Error("odd project code");
  const total = { runs: 0, requests: 0, left: 0, roots: 0 };
  await eachBackup(running, async (base) => {
    const { runs, requests, left } = await deleteFrom(base, story, true);
    total.runs += runs;
    total.requests += requests;
    total.left += left;
    total.roots++;
  });
  return total;
}

/** Run `clean` on the backup's mirror, then on every dated history folder; the checks are deleteBackupCopies'. */
async function eachBackup(running: () => Promise<boolean>, clean: (base: string) => Promise<void>) {
  await refuseRealDrives("WORK_BACKUP_ROOT");
  const root = BACKUP_ROOT();
  const history = path.join(root, "Work_Backup_History");
  const checkReady = async () => {
    const whole = (await realDir(root, "Work_Backup", "10_Projects", "5_SayAndKeep")) && (await realDir(history));
    if (!whole) throw new Error("the Work backup drive is not here, or not whole");
    if (await running()) throw new Error("the Work backup is running");
  };
  await checkReady();
  await clean(path.join(root, "Work_Backup"));
  for (const e of await listDir(history)) {
    if (e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name)) await clean(path.join(history, e.name)); // a link is no directory here
  }
  // again: the drive may have gone (it then looks empty), or a backup started and moved files behind us
  await checkReady();
}

/** The PC: a job that runs when it is on (as photoGone.ts). Only files directly in the two folders. */
export async function deletePcCopies(story: ErasedStory) {
  await refuseRealDrives("WORK_ROOT");
  const { code } = story;
  if (!SAFE.test(code)) throw new Error("odd project code");
  const times = timesOf(story);
  const [since, until] = [times.since, times.until].map((t) => new Date(t).toISOString());
  const out = `${COMFY_OUTPUT_WIN}\\SayAndKeep\\${code}`;
  await sendJob(
    requestName(`${code}-erased`),
    [
      `# SayAndKeep: the customer erased ${code}: delete its files in ComfyUI's input and output`,
      "$ErrorActionPreference = 'Stop'", // no date, no deleting
      `$since = [DateTimeOffset]::Parse('${since}').UtcDateTime`,
      `$until = [DateTimeOffset]::Parse('${until}').UtcDateTime`,
      "function Mine($dir, $re) { Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -cmatch $re -and $_.LastWriteTimeUtc -ge $since -and $_.LastWriteTimeUtc -le $until } }",
      `Mine '${COMFY_INPUT_WIN}' '^sayandkeep_${code}-S\\d+[._]' | Remove-Item -Force -ErrorAction SilentlyContinue`,
      `Mine '${out}' '^${code}-S\\d+_' | Remove-Item -Force -ErrorAction SilentlyContinue`,
      `'left: ' + (@(Mine '${COMFY_INPUT_WIN}' '^sayandkeep_${code}-S\\d+[._]').Count + @(Mine '${out}' '^${code}-S\\d+_').Count)`,
    ].join("\r\n"),
  );
}

// --- the customer's photos only (photoGone.ts): the story itself stays ---

type PhotoStory = { code: string; createdAt: Date; until: Date };
const IMAGE = "(?:jpe?g|png|heic|webp)";

/** This Mac's cached copies of the story's pictures (downloaded again when needed). */
export async function deleteCachedPhotos(projectId: string) {
  if (!SAFE.test(projectId)) throw new Error("odd project id");
  const dir = path.join(process.env.FILE_CACHE_DIR || path.join(os.tmpdir(), "sayandkeep-files"), projectId);
  for (const e of await listDir(dir)) if (new RegExp(`\\.${IMAGE}$`).test(e.name)) await rm(path.join(dir, e.name), { force: true });
}

/**
 * The photos given to the PC, on the Work drive and in its backup (which keeps what was deleted on Work):
 *   _ai_runs/<CODE>/ref_inputs — the customer's photos as sent (aiGen.ts writeRef, writeFacePhoto);
 *   all: talk_inputs/*.png (the person card, or the photo itself), the card's own runs, and the photos in the export
 *   packages (collect.ts: S01_customer_1.jpg, and S01_shot.jpg where the scene had a background photo).
 * Exact name shapes, and only files from this story's time: an older story may have had the same code.
 */
export async function deletePhotoFiles(
  story: PhotoStory,
  what: { all: boolean; cardRuns: string[]; packages: { dir: string; shots: number[] }[] },
  running: () => Promise<boolean> = isBackupRunning,
) {
  await refuseRealDrives("WORK_ROOT", "WORK_BACKUP_ROOT");
  const { code } = story;
  if (!SAFE.test(code)) throw new Error("odd project code");
  const home = ["10_Projects", "5_SayAndKeep"];
  await access(path.join(WORK(), ...home)).catch(() => {
    throw new Error("the Work drive is not here");
  });
  const since = story.createdAt.getTime() - SLACK_MS;
  const packages = what.packages.flatMap(({ dir, shots }) => {
    const name = path.basename(dir);
    return SAFE.test(name) && path.resolve(dir) === path.join(WORK(), ...home, name) ? [{ name, shots }] : [];
  });
  const ownRun = new RegExp(`^sayandkeep-(\\d{8})-\\d{6}-${code}-S\\d+-[a-z0-9_]+-[a-z0-9]{0,4}$`);

  const clean = async (base: string): Promise<number> => {
    let n = 0;
    const drop = async (folder: string[], mine: (name: string) => boolean) => {
      if (!(await realDir(base, ...folder))) return;
      for (const e of await listDir(path.join(base, ...folder))) {
        const companion = e.name.startsWith("._"); // macOS writes these beside a file on the backup drive
        if (!mine(companion ? e.name.slice(2) : e.name)) continue;
        await rm(path.join(base, ...folder, e.name), { recursive: true, force: true });
        if (!companion) n++;
      }
    };
    const timed = (re: RegExp) => (name: string) => {
      const at = Number(name.match(re)?.[1] ?? 0);
      return at >= since && at <= story.until.getTime();
    };
    const root = [...home, "_ai_runs"];
    // the name as it is on the disk (the drive may not tell C1 from c1)
    if ((await realDir(base, ...root)) && (await listDir(path.join(base, ...root))).some((e) => e.name === code && e.isDirectory())) {
      await drop([...root, code, "ref_inputs"], timed(new RegExp(`^${code}-S\\d+-(?:face-)?(\\d{13})\\.png$`)));
      if (what.all) await drop([...root, code, "talk_inputs"], timed(new RegExp(`^${code}-S\\d+-p\\d+-(\\d{13})\\.png$`)));
      for (const run of what.cardRuns) {
        const day = run.match(ownRun)?.[1];
        if (day) await drop([...root, code, `${day}_${run}`], (name) => name === "files");
      }
    }
    for (const run of what.cardRuns) if (ownRun.test(run)) await drop(["30_Workflows", "Relay", "out"], (name) => name === `${run}_files`);
    for (const p of packages) {
      const shot = new RegExp(`^S(\\d+)_shot\\.${IMAGE}$`);
      const sent = new RegExp(`^S\\d+_customer_\\d+\\.${IMAGE}$`);
      await drop([...home, p.name, "02_Source"], (name) => sent.test(name) || p.shots.includes(Number(name.match(shot)?.[1] ?? -1)));
    }
    return n;
  };

  const work = await clean(WORK());
  let backup = 0;
  await eachBackup(running, async (base) => {
    backup += await clean(base);
  });
  return { work, backup };
}

/** The PC: the photos in ComfyUI's input folder and (all) the card in its output, by a job that runs when it is on. */
export async function deletePcPhotos(story: PhotoStory, { all, card }: { all: boolean; card: boolean }) {
  await refuseRealDrives("WORK_ROOT");
  const { code } = story;
  if (!SAFE.test(code)) throw new Error("odd project code");
  const since = new Date(story.createdAt.getTime() - SLACK_MS).toISOString();
  // aiGen.ts refInput and faceInputs; all: also talkInputs' picture and the first frame of a clip made from a photo
  const input = `Mine '${COMFY_INPUT_WIN}' '^sayandkeep_${code}-S\\d+${all ? "(_ref|_face_ref_[a-z0-9]+|_talk\\d+_[a-z0-9]+)?" : "(_ref|_face_ref_[a-z0-9]+)"}\\.png$'`;
  const output = `Mine '${COMFY_OUTPUT_WIN}\\SayAndKeep\\${code}' '^${code}-S\\d+_edit_.*\\.png$'`;
  const finds = all && card ? [input, output] : [input];
  await sendJob(
    requestName(`${code}-photo_gone`),
    [
      `# SayAndKeep: delete the customer's photo copies for ${code}`,
      "$ErrorActionPreference = 'Stop'", // no date, no deleting
      `$since = [DateTimeOffset]::Parse('${since}').UtcDateTime`,
      "function Mine($dir, $re) { Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -cmatch $re -and $_.LastWriteTimeUtc -ge $since } }",
      ...finds.map((f) => `${f} | Remove-Item -Force -ErrorAction SilentlyContinue`),
      `'left: ' + (${finds.map((f) => `@(${f}).Count`).join(" + ")})`,
    ].join("\r\n"),
  );
}
