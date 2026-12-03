import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Resvg } from "@resvg/resvg-js";
import { db } from "./db";
import { collectProgress } from "./collect";
import { localPath, saveFile } from "./storage";
import { onVercel } from "./where";

/**
 * DEC-008: by default the site edits the video itself ("AI 자동 편집"); editing
 * in DaVinci Resolve is an option (then only the production package is used).
 *
 * Each scene becomes a 1920×1080 clip: the picture (slow zoom) or video clip,
 * the narration (Typecast / the customer's own voice / a real voice clip),
 * a caption, and a short fade. Title cards are drawn from the scene text.
 * The clips are joined into one MP4. Needs ffmpeg on the server.
 */

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const W = 1920;
const H = 1080;
const FPS = 30;
const FONT = process.env.CAPTION_FONT || "/System/Library/Fonts/AppleSDGothicNeo.ttc";
const FONT_FAMILY = process.env.CAPTION_FONT_FAMILY || "Apple SD Gothic Neo";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Break Korean text into lines of about n characters, at spaces when possible. */
function wrap(text: string, n: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > n && line) {
      lines.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) lines.push(line);
  return lines;
}

function png(svg: string) {
  return new Resvg(svg, {
    font: { fontFiles: [FONT], loadSystemFonts: false, defaultFontFamily: FONT_FAMILY },
  })
    .render()
    .asPng();
}

function titleCard(text: string) {
  const lines = wrap(text, 16).slice(0, 4);
  const size = 88;
  const top = H / 2 - ((lines.length - 1) * size * 1.35) / 2 + size / 3;
  return png(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#1c1917"/>${lines
      .map((l, i) => `<text x="${W / 2}" y="${top + i * size * 1.35}" font-size="${size}" fill="#fafaf9" text-anchor="middle" font-family="${FONT_FAMILY}">${esc(l)}</text>`)
      .join("")}</svg>`,
  );
}

function caption(text: string) {
  const lines = wrap(text, 26).slice(0, 3);
  const size = 54;
  const lh = size * 1.4;
  const boxH = lines.length * lh + 40;
  const y0 = H - 70 - boxH;
  return png(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect x="160" y="${y0}" width="${W - 320}" height="${boxH}" rx="18" fill="#000" fill-opacity="0.55"/>${lines
      .map((l, i) => `<text x="${W / 2}" y="${y0 + 20 + size + i * lh}" font-size="${size}" fill="#ffffff" text-anchor="middle" font-family="${FONT_FAMILY}">${esc(l)}</text>`)
      .join("")}</svg>`,
  );
}

async function duration(file: string) {
  const { stdout } = await run(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return Number(stdout.trim()) || 0;
}

/** Text written on a title card: the quoted words in the scene description, or the chosen title. */
function cardText(visual: string, fallback: string) {
  const m = visual.match(/[‘'“"]([^’'”"]{2,40})[’'”"]/);
  return m ? m[1] : fallback;
}

export async function renderAutoVideo(projectId: string) {
  const p = await collectProgress(projectId);
  if (!p) return;
  await db.project.update({ where: { id: projectId }, data: { status: "video_rendering" } });
  // On Vercel: no ffmpeg and only a few minutes per call. "video_rendering" is the request;
  // the Mac worker (scripts/worker.ts) renders it.
  if (onVercel()) {
    await db.event.create({ data: { projectId, type: "render_wanted" } });
    return;
  }
  const dir = await mkdtemp(path.join(os.tmpdir(), "sayandkeep-render-"));
  try {
    const [showings, tellings, plan] = await Promise.all([
      db.showing.findMany({ where: { projectId } }),
      db.telling.findMany({ where: { projectId } }),
      db.plan.findFirst({ where: { projectId, status: "confirmed" }, orderBy: { version: "desc" } }),
    ]);
    const title = plan?.chosenTitle ?? "";
    const segments: string[] = [];

    for (const [i, r] of p.rows.entries()) {
      const s = r.scene;
      const seg = path.join(dir, `seg${String(i).padStart(2, "0")}.mp4`);

      // Sound: narration asset, or the customer's real voice, or silence.
      let audio: string | null = null;
      if (r.narrationAsset) audio = await localPath(r.narrationAsset.filePath);
      else if (s.sound === "original" && s.originalTellingId) {
        const t = tellings.find((x) => x.id === s.originalTellingId);
        if (t?.audioPath) audio = await localPath(t.audioPath);
      }
      const audioSec = audio ? await duration(audio) : 0;
      const dur = Math.max(s.durationSec, audioSec + 0.8, 2.5);

      // Picture: title card, the customer's photo, or the collected picture/clip.
      let visual: string;
      let isVideo = false;
      let still = false;
      const media = ((s.choiceShowingIds as string[] | null) ?? [])
        .map((id) => showings.find((x) => x.id === id && x.familyOk !== false))
        .find(Boolean);
      if (s.choice === "title_card") {
        visual = path.join(dir, `title${i}.png`);
        await writeFile(visual, titleCard(cardText(s.visual, i === 0 ? title : "")));
        still = true;
      } else if (s.choice === "customer_media" && media) {
        visual = await localPath(media.filePath);
        isVideo = media.mime.startsWith("video/");
      } else if (r.latestVisual && r.latestVisual.status === "ok") {
        visual = await localPath(r.latestVisual.filePath);
        isVideo = r.latestVisual.mime.startsWith("video/");
      } else {
        visual = path.join(dir, `missing${i}.png`);
        await writeFile(visual, titleCard(`장면 ${i + 1}`));
        still = true;
      }

      const words = s.sound === "original" ? (s.originalQuote ?? "") : s.sound === "narration" ? s.narration : "";
      const cap = path.join(dir, `cap${i}.png`);
      await writeFile(cap, words ? caption(words) : png(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"></svg>`));

      const frames = Math.ceil(dur * FPS);
      const cover = `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2}`;
      const base = isVideo
        ? `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1[bg]`
        : still
          ? `[0:v]scale=${W}:${H},fps=${FPS},setsar=1[bg]`
          : `[0:v]${cover},zoompan=z='min(zoom+0.0007,1.12)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${FPS},setsar=1[bg]`;
      const fade = Math.min(0.5, dur / 4);
      const filter = [
        base,
        `[bg][1:v]overlay=0:0,fade=t=in:st=0:d=${fade},fade=t=out:st=${(dur - fade).toFixed(2)}:d=${fade},format=yuv420p[v]`,
        `[2:a]aresample=48000,apad,atrim=0:${dur.toFixed(2)},afade=t=out:st=${(dur - fade).toFixed(2)}:d=${fade}[a]`,
      ].join(";");
      const inputs = [
        ...(isVideo ? ["-stream_loop", "-1", "-i", visual] : still ? ["-loop", "1", "-i", visual] : ["-i", visual]),
        "-loop", "1", "-i", cap,
        ...(audio ? ["-i", audio] : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]),
      ];
      await run(FFMPEG, [
        "-y", "-v", "error", ...inputs,
        "-filter_complex", filter, "-map", "[v]", "-map", "[a]",
        "-t", dur.toFixed(2), "-r", String(FPS),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-c:a", "aac", "-ac", "2", "-ar", "48000", seg,
      ], { maxBuffer: 1 << 24 });
      segments.push(seg);
    }

    const list = path.join(dir, "list.txt");
    await writeFile(list, segments.map((f) => `file '${f}'`).join("\n"));
    const out = path.join(dir, "video.mp4");
    await run(FFMPEG, ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out]);
    const rel = await saveFile(projectId, "video/mp4", await readFile(out));
    const seconds = Math.round(await duration(out));
    await db.project.update({
      where: { id: projectId },
      data: { autoVideoPath: rel, status: "video_tim_review", videoComment: null },
    });
    await db.event.create({ data: { projectId, type: "video_rendered", detail: { seconds, scenes: segments.length } } });
    return { rel, seconds };
  } catch (error) {
    await db.project.update({ where: { id: projectId }, data: { status: "video_failed" } });
    await db.event.create({
      data: { projectId, type: "video_failed", detail: { error: error instanceof Error ? error.message.slice(0, 500) : "unknown" } },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
