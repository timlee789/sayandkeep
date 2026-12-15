import { mkdir, readFile, rename, stat, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";

/**
 * DEC-009: talk to Tim's RTX 5090 ComfyUI the same way every AI does
 * (vault KB-013): write request files into the Work drive and read the
 * results. The site never opens a network connection to Windows; the Mac
 * relay (mac_relay.py) and the Windows job runner do that.
 *
 *   30_Workflows/Relay/inbox/<name>.json  → Relay/out/<name>.json (+ <name>_files/)
 *   30_Workflows/Jobs/inbox/<name>.ps1    → Jobs/out/<name>.log  (last line EXITCODE=0)
 */

export const WORK_DRIVE = "/Volumes/work";
export const WORK = () => path.resolve(process.env.WORK_ROOT || WORK_DRIVE);
const RELAY = () => path.join(WORK(), "30_Workflows", "Relay");
const JOBS = () => path.join(WORK(), "30_Workflows", "Jobs");
export const COMFY_INPUT_WIN = "C:\\ComfyUI_windows_portable\\ComfyUI\\input";

/** Request names carry who sent them (KB-013 4절): sayandkeep-YYYYMMDD-HHMMSS-<desc>. */
export function requestName(desc: string) {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const safe = desc.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  return `sayandkeep-${stamp}-${safe}-${Math.random().toString(36).slice(2, 6)}`;
}

async function age(file: string) {
  try {
    const t = (await readFile(file, "utf8")).trim();
    return (Date.now() - new Date(t).getTime()) / 1000; // local time ISO, as the relay writes it
  } catch {
    return Infinity;
  }
}

/** Is the Mac relay running? (heartbeat every 3 s; older than 20 s means stopped) */
export async function relayAlive() {
  return (await age(path.join(RELAY(), "heartbeat.txt"))) < 20;
}

/** Write atomically: <name>.json.part, then rename (KB-013). */
export async function sendRequest(name: string, body: object) {
  const inbox = path.join(RELAY(), "inbox");
  const part = path.join(inbox, `${name}.json.part`);
  await writeFile(part, JSON.stringify(body, null, 2), { flag: "wx" });
  await rename(part, path.join(inbox, `${name}.json`));
}

export type RelayResult = {
  ok?: boolean;
  error?: string;
  result?: { state?: string; files?: string[]; windows_up?: boolean; windows_port_8188_open?: boolean; [k: string]: unknown };
  [k: string]: unknown;
};

/** The relay's answer, or null while it is still working. */
export async function readResult(name: string): Promise<RelayResult | null> {
  try {
    return JSON.parse(await readFile(path.join(RELAY(), "out", `${name}.json`), "utf8"));
  } catch {
    return null;
  }
}

/** Windows job (PowerShell). UTF-8 with BOM, written as .ps1.part then renamed (KB-013). */
export async function sendJob(name: string, script: string) {
  const inbox = path.join(JOBS(), "inbox");
  const part = path.join(inbox, `${name}.ps1.part`);
  await writeFile(part, "\uFEFF" + script, { flag: "wx" });
  await rename(part, path.join(inbox, `${name}.ps1`));
}

/** "ok" when the job log reports EXITCODE=0, "failed" for another code, null while running. */
export async function readJob(name: string): Promise<"ok" | "failed" | null> {
  try {
    const log = (await readFile(path.join(JOBS(), "out", `${name}.log`), "utf8")).trim();
    // The runner's last line is "EXITCODE=<n>  END=<time>" (see Jobs/out/*.log).
    const codes = [...log.matchAll(/EXITCODE=(-?\d+)/g)];
    if (!codes.length) return null;
    return codes.at(-1)![1] === "0" ? "ok" : "failed";
  } catch {
    return null;
  }
}

/** Work-relative path (as the relay reports it) → Windows path on Z:. */
export const toWindows = (workRel: string) => "Z:\\" + workRel.replace(/\//g, "\\");

/** PowerShell: copy a Work file into ComfyUI's input folder under our own name. */
export function copyToComfyInputScript(workRel: string, inputName: string) {
  const src = toWindows(workRel).replace(/'/g, "''");
  const dst = `${COMFY_INPUT_WIN}\\${inputName}`.replace(/'/g, "''");
  return [
    `# SayAndKeep: copy a generated file into ComfyUI input (${inputName})`,
    `$src = '${src}'`,
    `$dst = '${dst}'`,
    "Copy-Item -LiteralPath $src -Destination $dst -Force",
    "(Get-Item $dst).Length.ToString() + ' bytes'",
  ].join("\r\n");
}

/**
 * Relay/out is only a temporary drop (KB-013 6절). Move a finished request's
 * result into 10_Projects/5_SayAndKeep/_ai_runs/<CODE>/<YYYYMMDD>_<name>/
 * with _request.json and _result.json. Copy first, then move; never delete.
 */
export async function archiveRun(code: string, name: string) {
  const date = name.match(/-(\d{8})-/)?.[1] ?? "run";
  const dir = path.join(WORK(), "10_Projects", "5_SayAndKeep", "_ai_runs", code, `${date}_${name}`);
  await mkdir(dir, { recursive: true });
  const out = path.join(RELAY(), "out");
  const done = path.join(RELAY(), "done", `${name}.json`);
  try {
    await copyFile(done, path.join(dir, "_request.json"));
  } catch {
    /* the relay may not have moved it yet */
  }
  try {
    await rename(path.join(out, `${name}.json`), path.join(dir, "_result.json"));
  } catch {
    /* already archived */
  }
  try {
    const files = path.join(out, `${name}_files`);
    await stat(files);
    await rename(files, path.join(dir, "files"));
  } catch {
    /* no files */
  }
  return dir;
}

/** Read a result file. Paths from the relay are Work-relative; after archiving, look in the archive. */
export async function readWorkFile(workRel: string, archiveDir?: string) {
  try {
    return await readFile(path.join(WORK(), workRel));
  } catch (e) {
    if (!archiveDir) throw e;
    return readFile(path.join(archiveDir, "files", path.basename(workRel)));
  }
}
