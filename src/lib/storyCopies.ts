import { access, readdir, rm, rmdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { COMFY_INPUT_WIN, WORK, requestName, sendJob } from "./relay";
import { workDirPath } from "./clips/media";

/**
 * The copies of an erased story outside the site's storage (erase.ts eraseCopies, on the Mac only). Its rows are gone,
 * so they are found by Project.id and Project.code alone:
 *   - this Mac: the clips work folder and the cached stored files (by id);
 *   - the Work drive: the AI runs (_ai_runs/<CODE>) and the relay's and the PC jobs' files (sayandkeep-…-<CODE>-S…);
 *   - the PC: ComfyUI's input (sayandkeep_<CODE>-S…) and output (SayAndKeep\<CODE>\<CODE>-S…).
 * Codes are counted per database ("C20"), so the development site's stories and older ones share codes with the
 * customers' on the same drive. Two rules keep other files safe: only the exact name shapes our own code writes, and
 * nothing from before this story was made. Everything else in the folders stays (counted in `left`).
 * Not here: the export packages (a folder name Tim types; erase.ts cleared exportedTo) and _library, _tests, _design.
 */

const SAFE = /^[A-Za-z0-9_-]+$/; // as photoGone.ts
const COMFY_OUTPUT_WIN = COMFY_INPUT_WIN.replace(/input$/, "output");
const SLACK_MS = 60_000; // request names carry whole seconds; the PC has its own clock
const IN_FLIGHT_MS = 2 * 3600 * 1000; // longer than any step: a file left in running/ after this is a leftover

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

/**
 * The Work drive. Throws when the drive is not here, or while the relay or the PC still works on this story (its
 * result would come after us): the worker tries again later. The pending requests are taken out first.
 */
export async function deleteWorkCopies(story: { code: string; createdAt: Date }) {
  const { code } = story;
  if (!SAFE.test(code)) throw new Error("odd project code");
  const home = path.join(WORK(), "10_Projects", "5_SayAndKeep");
  await access(home).catch(() => {
    throw new Error("the Work drive is not here");
  });
  const since = story.createdAt.getTime() - SLACK_MS;
  // SAFE: nothing in the code needs escaping. After it always comes "-S<number>" and then "-": C1 is never C10.
  const request = `sayandkeep-(\\d{8})-(\\d{6})-${code}-(?:S\\d+-[a-z0-9_]+|warm)-[a-z0-9]{0,4}`;
  const requestFile = new RegExp(`^${request}(?:_files|(?:\\.(?:json|ps1|log|part|interrupted))+)$`);
  const runFolder = new RegExp(`^(?:\\d{8}|run)_${request}$`);
  const inputFile = new RegExp(`^${code}-S\\d+-(?:face-|p\\d+-)?(\\d{13})\\.(?:png|wav)$`);
  const madeAt = (re: RegExp, name: string) => {
    const m = name.match(re);
    return m ? stampMs(m[1], m[2]) : null;
  };
  const drop = (...parts: string[]) => rm(path.join(...parts), { recursive: true, force: true });

  // 1. the relay's and the PC jobs' folders (shared by every AI: only our own request names with this code)
  let requests = 0;
  let busy = false;
  const boxes = [path.join(WORK(), "30_Workflows", "Relay"), path.join(WORK(), "30_Workflows", "Jobs")];
  for (const sub of ["inbox", "running", "done", "out"]) {
    for (const box of boxes) {
      for (const e of await listDir(path.join(box, sub))) {
        const at = madeAt(requestFile, e.name);
        if (at === null || at < since) continue;
        if (sub === "running") {
          const { mtimeMs } = await stat(path.join(box, sub, e.name)).catch(() => ({ mtimeMs: 0 }));
          if (Date.now() - Math.max(at, mtimeMs) < IN_FLIGHT_MS) {
            busy = true;
            continue;
          }
        }
        await drop(box, sub, e.name);
        requests++;
      }
    }
  }

  // 2. the archive of the AI runs and the pictures and voices given to them
  let runs = 0;
  let left = 0;
  const root = path.join(home, "_ai_runs");
  // the name as it is on the disk (the drive may not tell C1 from c1)
  if ((await listDir(root)).some((e) => e.name === code && e.isDirectory())) {
    const dir = path.join(root, code);
    for (const e of await listDir(dir)) {
      if (e.isDirectory() && /^(?:clip|edit|ref|talk)_inputs$/.test(e.name)) {
        for (const f of await listDir(path.join(dir, e.name))) {
          const at = Number(f.name.match(inputFile)?.[1] ?? 0);
          if (at >= since) {
            await drop(dir, e.name, f.name);
            runs++;
          } else left++;
        }
        await rmdir(path.join(dir, e.name)).catch(() => {}); // only when empty
        continue;
      }
      const at = madeAt(runFolder, e.name);
      if (at !== null && at >= since) {
        await drop(dir, e.name);
        runs++;
      } else left++;
    }
    await rmdir(dir).catch(() => {}); // only when empty
  }
  if (busy) throw new Error("the PC is still working on this story");
  return { runs, requests, left };
}

/** The PC: a job that runs when it is on (as photoGone.ts). Only files directly in the two folders. */
export async function deletePcCopies(story: { code: string; createdAt: Date }) {
  const { code } = story;
  if (!SAFE.test(code)) throw new Error("odd project code");
  const since = new Date(story.createdAt.getTime() - SLACK_MS).toISOString();
  const out = `${COMFY_OUTPUT_WIN}\\SayAndKeep\\${code}`;
  await sendJob(
    requestName(`${code}-erased`),
    [
      `# SayAndKeep: the customer erased ${code}: delete its files in ComfyUI's input and output`,
      "$ErrorActionPreference = 'Stop'", // no date, no deleting
      `$since = [DateTimeOffset]::Parse('${since}').UtcDateTime`,
      "function Mine($dir, $re) { Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -cmatch $re -and $_.LastWriteTimeUtc -ge $since } }",
      `Mine '${COMFY_INPUT_WIN}' '^sayandkeep_${code}-S\\d+[._]' | Remove-Item -Force -ErrorAction SilentlyContinue`,
      `Mine '${out}' '^${code}-S\\d+_' | Remove-Item -Force -ErrorAction SilentlyContinue`,
      `'left: ' + (@(Mine '${COMFY_INPUT_WIN}' '^sayandkeep_${code}-S\\d+[._]').Count + @(Mine '${out}' '^${code}-S\\d+_').Count)`,
    ].join("\r\n"),
  );
}
