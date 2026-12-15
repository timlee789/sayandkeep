import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

/** ffmpeg / ffprobe / sips on the Mac worker (DEC-050 ③). */
const run = promisify(execFile);
export const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
export const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";

export async function ff(args: string[]) {
  await run(FFMPEG, ["-v", "error", "-y", ...args], { maxBuffer: 64 * 1024 * 1024 });
}

/** The path of workDir, without making the folder. */
export const workDirPath = (projectId: string, sub = "") =>
  path.join(process.env.CLIPS_WORK_DIR || path.join(os.tmpdir(), "sayandkeep-clips"), projectId.replace(/[^A-Za-z0-9_-]/g, ""), sub);

/** Where a story's working files live on the worker (proxies, frames, sound, parts of a render). Not kept. */
export async function workDir(projectId: string, sub = "") {
  const dir = workDirPath(projectId, sub);
  await mkdir(dir, { recursive: true });
  return dir;
}

/** The Mac's hardware encoder is about 6.6× faster (T48); elsewhere libx264. */
export const H264 = process.platform === "darwin" ? ["-c:v", "h264_videotoolbox"] : ["-c:v", "libx264", "-preset", "veryfast"];

export type Probe = { duration: number; width: number; height: number; rotation: number; creationTime: string | null; hasAudio: boolean };
export async function probe(file: string): Promise<Probe> {
  const { stdout } = await run(FFPROBE, [
    "-v", "error", "-show_entries",
    "format=duration:format_tags=creation_time,com.apple.quicktime.creationdate:stream=codec_type,width,height:stream_tags=rotate:stream_side_data=rotation",
    "-of", "json", file,
  ]);
  const j = JSON.parse(stdout) as {
    format?: { duration?: string; tags?: Record<string, string> };
    streams?: { codec_type: string; width?: number; height?: number; tags?: { rotate?: string }; side_data_list?: { rotation?: number }[] }[];
  };
  const v = j.streams?.find((s) => s.codec_type === "video");
  const rot = Number(v?.tags?.rotate ?? v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) || 0;
  const tags = j.format?.tags ?? {};
  return {
    duration: Number(j.format?.duration ?? 0) || 0,
    width: v?.width ?? 0,
    height: v?.height ?? 0,
    rotation: ((Math.round(rot) % 360) + 360) % 360,
    // iPhone: com.apple.quicktime.creationdate is local time with the offset — better than creation_time (UTC, often the save time)
    creationTime: tags["com.apple.quicktime.creationdate"] ?? tags.creation_time ?? null,
    hasAudio: Boolean(j.streams?.some((s) => s.codec_type === "audio")),
  };
}

/** Upright size (a phone video turned 90° is taller than wide). */
export const upright = (p: { width: number; height: number; rotation: number }) => (p.rotation === 90 || p.rotation === 270 ? { w: p.height, h: p.width } : { w: p.width, h: p.height });

/** A wall-clock time in a time zone → UTC Date. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(guess));
    const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asLocal = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
    return new Date(guess - (asLocal - guess));
  } catch {
    return new Date(guess);
  }
}

/**
 * 4절 촬영 시각 (DEC-050, T48): the time in the file name first (DJI, Samsung, Android: 20260110_093012 or
 * 20260110093012, the camera's own clock), then the file's own record (iPhone creationdate / creation_time / EXIF),
 * then null (upload order).
 */
export function timeFromName(name: string, tz: string): Date | null {
  const m = /(20\d{2})(\d{2})(\d{2})[_-]?(\d{2})(\d{2})(\d{2})/.exec(name);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  return zonedToUtc(y, mo, d, h, mi, s, tz);
}

export function timeFromMeta(value: string | null): Date | null {
  if (!value) return null;
  const t = new Date(value);
  // 1904/1970 = the camera never set its clock
  return Number.isNaN(t.getTime()) || t.getUTCFullYear() < 2000 ? null : t;
}

/** Photo: EXIF DateTimeOriginal ("2026:01:10 09:30:12", camera clock) and the offset if the phone wrote one. */
export async function photoInfo(file: string, tz: string): Promise<{ width: number; height: number; shotAt: Date | null }> {
  const meta = await sharp(file).metadata();
  let shotAt: Date | null = null;
  if (meta.exif) {
    const text = meta.exif.toString("latin1");
    const m = /(20\d{2}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(text);
    if (m) {
      const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
      const off = /([+-])(\d{2}):(\d{2})\0/.exec(text.slice(m.index, m.index + 400)); // OffsetTimeOriginal, near it
      shotAt = off ? new Date(Date.UTC(y, mo - 1, d, h, mi, s) - (off[1] === "-" ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3])) * 60000) : zonedToUtc(y, mo, d, h, mi, s, tz);
    }
  }
  const turned = (meta.orientation ?? 1) >= 5;
  return { width: (turned ? meta.height : meta.width) ?? 0, height: (turned ? meta.width : meta.height) ?? 0, shotAt };
}

/** HEIC (iPhone photos) → JPEG with macOS sips; others are read by sharp directly. */
export async function photoJpeg(src: string, out: string, maxW = 1920) {
  let from = src;
  if (/\.(heic|heif)$/i.test(src)) {
    const tmp = `${out}.src.jpg`;
    await run("sips", ["-s", "format", "jpeg", src, "--out", tmp]);
    from = tmp;
  }
  await sharp(from).rotate().resize({ width: maxW, height: Math.round((maxW * 9) / 16) * 2, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toFile(out);
  return out;
}
