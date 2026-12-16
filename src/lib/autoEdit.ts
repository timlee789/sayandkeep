import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Resvg } from "@resvg/resvg-js";
import { db } from "./db";
import { collectProgress } from "./collect";
import { stopIfErased } from "./erased";
import { localPath, saveFile } from "./storage";
import { onVercel } from "./where";
import { cutAudio } from "./ownVoice";
import sharp from "sharp";
import { CARD_BOX, CARD_PX, LAYOUT_C, cardMaskPng, cardShadowPng, subtitlePng, subtitleScreens, talkOf, talkTimeline } from "./talking";
import { MOOD_CHANGE_SEC, moodClip, type MoodClip } from "./mood";
import { scenarioMood } from "./moodPick";
import { loudness, speechEdges } from "./pauses";
import { captionScreens, sceneSeconds, zoompan } from "./pictureVideo";

/**
 * DEC-008: by default the site edits the video itself ("AI 자동 편집"); editing
 * in DaVinci Resolve is an option (then only the production package is used).
 *
 * Each scene becomes a 1920×1080 clip: the picture (always moving, pictureVideo.ts) or video clip,
 * the narration (Typecast / the customer's own voice / a real voice clip),
 * captions, and a short fade. Title cards are drawn from the scene text.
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

function caption(lines: string[]) {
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
  if (m) return m[1];
  // Tim 2026-12-04: a short description with no quotes ("처음 미국에 온 날") is the words themselves
  const plain = visual.trim();
  return plain && plain.length <= 24 ? plain : fallback;
}

/** Fade from/to black only at the very start and end of the film; scenes in between crossfade. */
function blackFades(len: number, fadeIn: boolean, fadeOut: boolean) {
  const f = Math.min(0.5, len / 4);
  return `${fadeIn ? `fade=t=in:st=0:d=${f},` : ""}${fadeOut ? `fade=t=out:st=${(len - f).toFixed(2)}:d=${f},` : ""}`;
}

/** Tim 2026-12-04: scenes overlap this long and blend into each other (no black screen between them). */
export const CROSSFADE_SEC = 0.6;

/**
 * Join the scenes: each scene (but the last) was rendered CROSSFADE_SEC longer, and the next one fades in
 * over that tail. The sound is not overlapped: each scene's sound is cut at its own length and they follow
 * one another, so the next scene's voice starts with its picture.
 */
async function joinScenes(segments: string[], durs: number[], out: string) {
  if (segments.length === 1) {
    await run(FFMPEG, ["-y", "-v", "error", "-i", segments[0], "-c", "copy", "-movflags", "+faststart", out]);
    return;
  }
  const parts: string[] = [];
  let v = "0:v";
  let at = 0;
  for (let k = 1; k < segments.length; k++) {
    at += durs[k - 1];
    const o = k === segments.length - 1 ? "v" : `x${k}`;
    parts.push(`[${v}][${k}:v]xfade=transition=fade:duration=${CROSSFADE_SEC}:offset=${at.toFixed(3)}${o === "v" ? ",format=yuv420p" : ""}[${o}]`);
    v = o;
  }
  segments.forEach((_, k) => parts.push(`[${k}:a]atrim=0:${durs[k].toFixed(3)},asetpts=PTS-STARTPTS,afade=t=out:st=${Math.max(0, durs[k] - 0.15).toFixed(3)}:d=0.15[a${k}]`));
  parts.push(`${segments.map((_, k) => `[a${k}]`).join("")}concat=n=${segments.length}:v=0:a=1[a]`);
  await run(FFMPEG, [
    "-y", "-v", "error", ...segments.flatMap((f) => ["-i", f]),
    "-filter_complex", parts.join(";"), "-map", "[v]", "-map", "[a]",
    "-r", String(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
    "-c:a", "aac", "-ac", "2", "-ar", "48000", "-movflags", "+faststart", out,
  ], { maxBuffer: 1 << 24 });
}

/**
 * A clip for a scene longer than itself: a little slower (at most 1.25 times), then again from its start with a soft
 * join — before, it jumped back to its first picture.
 */
async function longerClip(file: string, sec: number, out: string) {
  const own = await duration(file);
  if (!own || own >= sec) return file;
  const slow = Math.min(1.25, (sec + 0.1) / own);
  const L = own * slow;
  const F = Math.min(CROSSFADE_SEC, L / 4);
  const n = Math.max(1, Math.ceil((sec - F) / (L - F)));
  const parts = [`[0:v]setpts=PTS*${slow.toFixed(4)},fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,split=${n}${Array.from({ length: n }, (_, k) => `[c${k}]`).join("")}`];
  let v = "c0";
  for (let k = 1; k < n; k++) {
    parts.push(`[${v}][c${k}]xfade=transition=fade:duration=${F.toFixed(3)}:offset=${(k * (L - F) - 1 / FPS).toFixed(3)}[j${k}]`);
    v = `j${k}`;
  }
  await run(FFMPEG, ["-y", "-v", "error", "-i", file, "-filter_complex", parts.join(";"), "-map", `[${v}]`, "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", out], { maxBuffer: 1 << 24 });
  return out;
}

/** Tim 2026-12-04: after each lip-sync piece the face eases back to the card photo (every piece starts from it). */
export const TALK_SETTLE_SEC = 0.4;

/**
 * DEC-038 ② one scene: background (slow zoom) + soft shadow + the speaking card (the card photo, with each
 * lip-sync piece laid at its own start time and easing back into the photo when it ends) in a rounded 480 px square at the bottom right +
 * subtitle screens fading in and out + the customer's own recording.
 */
export async function talkingSegment(a: {
  dir: string; i: number; seg: string; talks: { file: string; start: number; dur: number; lead: number; tail: number }[]; visual: string; isVideo: boolean; still: boolean;
  audio: string | null; audioSec: number; dur: number; words: string; kit: { shadow: string; mask: string; card: string | null };
  /** rendered length: dur + the crossfade overlap into the next scene (Tim 2026-12-04: no black between scenes) */
  len?: number; fadeIn?: boolean; fadeOut?: boolean;
  /** screen C: `visual` is the whole video's mood background; this scene starts there (seconds), so it flows on across scenes */
  bgAt?: number;
}) {
  const { dir, i, seg, visual, isVideo, still, audio, audioSec, dur, words, kit } = a;
  const len = a.len ?? dur;
  // The card photo is the rest pose: every lip-sync piece starts from it, so the face sits on it
  // whenever nobody speaks, and each piece eases back into it when it ends (no jump at joins).
  let card = kit.card;
  if (!card && a.talks.length) {
    card = path.join(dir, `rest${i}.png`);
    await run(FFMPEG, ["-y", "-v", "error", "-i", a.talks[0].file, "-frames:v", "1", card]);
  }
  const screens = words ? subtitleScreens(words, audioSec || dur) : [];
  const subs: string[] = [];
  for (const [k, sc] of screens.entries()) {
    const f = path.join(dir, `sub${i}_${k}.png`);
    await writeFile(f, subtitlePng(sc.lines, W, H));
    subs.push(f);
  }
  const frames = Math.ceil(len * FPS);
  const cover = `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2}`;
  const base = isVideo
    ? `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1[bg]`
    : still
      ? `[0:v]scale=${W}:${H},fps=${FPS},setsar=1[bg]`
      : `[0:v]${cover},zoompan=z='min(zoom+0.0005,1.08)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${FPS},setsar=1[bg]`;
  const S = CARD_BOX.size;
  const parts = [base, `[bg][1:v]overlay=0:0[b0]`];
  let last = "b0";
  let n = 4; // inputs: 0 bg, 1 shadow, 2 audio, 3 mask, (4 card, 5.. pieces), subs
  const sq = `scale=${S}:${S}:force_original_aspect_ratio=increase,crop=${S}:${S}`;
  if (card) {
    // inputs: 4 = the card, 5.. = the pieces, then subtitles
    parts.push(`[4:v]${sq},fps=${FPS},format=rgba,trim=0:${len.toFixed(2)}[r]`);
    let f = "r";
    // latest piece first, so an earlier piece's fading tail lies over the start of the next one
    for (let k = a.talks.length - 1; k >= 0; k--) {
      const t = a.talks[k];
      // the scene's last piece plays to its own end (it settles on the photo in its quiet tail);
      // a piece followed by another is cut where the next one starts, and fades over it
      const keep = k === a.talks.length - 1 ? t.dur + t.tail : t.dur;
      parts.push(
        `[${5 + k}:v]trim=start=${t.lead.toFixed(3)}:end=${(t.lead + keep).toFixed(3)},setpts=PTS-STARTPTS,${sq},fps=${FPS},format=rgba,tpad=stop_mode=clone:stop_duration=${TALK_SETTLE_SEC},fade=t=out:st=${keep.toFixed(3)}:d=${TALK_SETTLE_SEC}:alpha=1,setpts=PTS+${t.start.toFixed(3)}/TB[t${k}]`,
        `[${f}][t${k}]overlay=0:0:eof_action=pass[r${k}]`,
      );
      f = `r${k}`;
    }
    parts.push(`[3:v]format=gray,scale=${S}:${S}[m]`, `[${f}][m]alphamerge[f]`, `[b0][f]overlay=${CARD_BOX.x}:${CARD_BOX.y}[b1]`);
    last = "b1";
    n = 5 + a.talks.length;
  }
  screens.forEach((sc, k) => {
    const fi = n + k;
    const d = 0.25;
    parts.push(
      `[${fi}:v]format=rgba,fade=t=in:st=${sc.from}:d=${d}:alpha=1,fade=t=out:st=${Math.max(sc.from + d, sc.to - d).toFixed(2)}:d=${d}:alpha=1[s${k}]`,
      `[${last}][s${k}]overlay=0:0[o${k}]`,
    );
    last = `o${k}`;
  });
  parts.push(
    `[${last}]${blackFades(len, a.fadeIn ?? true, a.fadeOut ?? true)}format=yuv420p[v]`,
    `[2:a]aresample=48000,apad,atrim=0:${len.toFixed(2)}[a]`,
  );
  const inputs = [
    ...(a.bgAt !== undefined ? ["-ss", a.bgAt.toFixed(3), "-i", visual] : isVideo ? ["-stream_loop", "-1", "-i", visual] : still ? ["-loop", "1", "-i", visual] : ["-i", visual]),
    "-loop", "1", "-i", kit.shadow,
    ...(audio ? ["-i", audio] : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]),
    "-loop", "1", "-i", kit.mask,
    ...(card ? ["-loop", "1", "-i", card, ...a.talks.flatMap((t) => ["-i", t.file])] : []),
    ...subs.flatMap((f) => ["-loop", "1", "-i", f]),
  ];
  await run(FFMPEG, [
    "-y", "-v", "error", ...inputs,
    "-filter_complex", parts.join(";"), "-map", "[v]", "-map", "[a]",
    "-t", len.toFixed(2), "-r", String(FPS),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
    "-c:a", "aac", "-ac", "2", "-ar", "48000", seg,
  ], { maxBuffer: 1 << 24 });
  return subs.map((file, k) => ({ file, from: screens[k].from, to: screens[k].to }));
}

/**
 * Tim 2026-12-04 (T24): "사람은 하나의 컷으로 배경은 여러 컷으로". The scenes are joined without the person,
 * then ONE person layer goes on top: the card photo for the whole span, every take laid at its place on
 * the timeline (each take starts and ends on that photo, facing the camera, so they join without a jump),
 * with the shadow, in the rounded square at the bottom right, fading in and out once.
 */
async function overlayPerson(a: {
  video: string; out: string; shadow: string; mask: string; card: string;
  span: { start: number; end: number }; takes: { file: string; start: number; dur: number; lead: number }[];
}) {
  const S = CARD_BOX.size;
  const L = a.span.end - a.span.start;
  const F = Math.min(CROSSFADE_SEC, L / 4);
  const sq = `scale=${S}:${S}:force_original_aspect_ratio=increase,crop=${S}:${S}`;
  const fades = `fade=t=in:st=0:d=${F}:alpha=1,fade=t=out:st=${(L - F).toFixed(3)}:d=${F}:alpha=1,setpts=PTS+${a.span.start.toFixed(3)}/TB`;
  // inputs: 0 video, 1 shadow, 2 mask, 3 card, 4.. takes
  const parts = [`[3:v]${sq},fps=${FPS},format=rgba,trim=0:${L.toFixed(3)},setpts=PTS-STARTPTS[r]`];
  let f = "r";
  a.takes.forEach((t, k) => {
    parts.push(
      `[${4 + k}:v]trim=start=${t.lead.toFixed(3)}:end=${(t.lead + t.dur).toFixed(3)},setpts=PTS-STARTPTS,${sq},fps=${FPS},format=rgba,setpts=PTS+${(t.start - a.span.start).toFixed(3)}/TB[t${k}]`,
      `[${f}][t${k}]overlay=0:0:eof_action=pass[r${k}]`,
    );
    f = `r${k}`;
  });
  parts.push(
    `[2:v]format=gray,scale=${S}:${S}[m]`,
    `[${f}][m]alphamerge,${fades}[p]`,
    `[1:v]format=rgba,trim=0:${L.toFixed(3)},setpts=PTS-STARTPTS,${fades}[sh]`,
    `[0:v][sh]overlay=0:0:eof_action=pass[b]`,
    `[b][p]overlay=${CARD_BOX.x}:${CARD_BOX.y}:eof_action=pass,format=yuv420p[v]`,
  );
  await run(FFMPEG, [
    "-y", "-v", "error", "-i", a.video, "-loop", "1", "-i", a.shadow, "-loop", "1", "-i", a.mask, "-loop", "1", "-i", a.card,
    ...a.takes.flatMap((t) => ["-i", t.file]),
    "-filter_complex", parts.join(";"), "-map", "[v]", "-map", "0:a",
    "-r", String(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "copy", "-movflags", "+faststart", a.out,
  ], { maxBuffer: 1 << 24 });
}

/**
 * Screen C: the mood clip as ONE background for the whole video, `sec` long. The clip is looped with a soft join
 * (its last seconds dissolve into its start, so the loop has no jump), then each scene takes its own stretch (bgAt).
 */
async function moodLoop(clip: MoodClip, sec: number, out: string) {
  const L = clip.duration;
  const F = Math.min(2, L / 4);
  const unit = out.replace(/\.mp4$/, "_unit.mp4");
  await run(FFMPEG, [
    "-y", "-v", "error", "-i", clip.file, "-filter_complex",
    `[0:v]fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,split=2[x][y];` +
      `[x]trim=start=${F},setpts=PTS-STARTPTS[body];[y]trim=end=${F},setpts=PTS-STARTPTS[head];` +
      `[body][head]xfade=transition=fade:duration=${F}:offset=${(L - 2 * F).toFixed(3)},format=yuv420p[v]`,
    "-map", "[v]", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", unit,
  ], { maxBuffer: 1 << 24 });
  await run(FFMPEG, ["-y", "-v", "error", "-stream_loop", "-1", "-i", unit, "-t", sec.toFixed(2), "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-r", String(FPS), out], { maxBuffer: 1 << 24 });
}

/** Screen C (C3): the main mood from the start, then each change dissolving in over MOOD_CHANGE_SEC from its time */
async function moodTrack(parts: { clip: MoodClip; at: number }[], sec: number, out: string) {
  if (parts.length === 1) return moodLoop(parts[0].clip, sec, out);
  const X = MOOD_CHANGE_SEC;
  const files: string[] = [];
  for (const [k, pt] of parts.entries()) {
    const f = out.replace(/\.mp4$/, `_part${k}.mp4`);
    await moodLoop(pt.clip, (k + 1 < parts.length ? parts[k + 1].at + X : sec) - pt.at, f);
    files.push(f);
  }
  const graph: string[] = [];
  let v = "0:v";
  for (let k = 1; k < parts.length; k++) {
    const o = k === parts.length - 1 ? "v" : `m${k}`;
    graph.push(`[${v}][${k}:v]xfade=transition=fade:duration=${X}:offset=${parts[k].at.toFixed(3)}${o === "v" ? ",format=yuv420p" : ""}[${o}]`);
    v = o;
  }
  await run(FFMPEG, [
    "-y", "-v", "error", ...files.flatMap((f) => ["-i", f]), "-filter_complex", graph.join(";"), "-map", "[v]",
    "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-r", String(FPS), out,
  ], { maxBuffer: 1 << 24 });
}

/**
 * Screen C, C4 (design §4, T40 sample C): one B-roll picture as a clip `dur` long — slow zoom (8 %, in or out), the
 * shape decides the frame: wide → the whole screen; tall or square → in the middle at screen height, the sides the
 * same photo blurred; small (long side < BROLL.smallPx) → not enlarged, in a white frame with a shadow where the card
 * stands, on the mood background of those seconds (`mood` from `at`).
 */
async function brollClip(a: { file: string; dur: number; zoomIn: boolean; mood: string | null; at: number; out: string }) {
  const { BROLL } = await import("./broll");
  const img = sharp(await readFile(a.file)).rotate();
  const meta = await img.metadata();
  const flip = (meta.orientation ?? 1) >= 5;
  const w = (flip ? meta.height : meta.width) ?? W;
  const h = (flip ? meta.width : meta.height) ?? H;
  const src = await img.toBuffer();
  const n = Math.round(a.dur * FPS);
  const [z0, z1] = a.zoomIn ? [1, 1 + BROLL.zoom] : [1 + BROLL.zoom, 1];
  const zoom = `zoompan=z='${z0}+(${(z1 - z0).toFixed(3)})*on/${n}':d=${n}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${FPS}`;
  const enc = ["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", String(FPS), "-t", a.dur.toFixed(3), a.out];
  const frame = a.out.replace(/\.mp4$/, ".png");
  if (Math.max(w, h) < BROLL.smallPx) {
    // small: not enlarged (only made smaller to fit), in a white frame with a soft shadow, where the speaking card
    // stands — the subtitles on the left stay clear (T44: in the middle they ran across the photo). ×2 for the smooth zoom.
    const pad = 14;
    const fit = Math.min(1, (CARD_BOX.size - pad * 2) / Math.max(w, h));
    const pw = Math.round(w * fit), ph = Math.round(h * fit);
    const fw = (pw + pad * 2) * 2, fh = (ph + pad * 2) * 2;
    const cx = (CARD_BOX.x + CARD_BOX.size / 2) * 2, cy = (CARD_BOX.y + CARD_BOX.size / 2) * 2;
    const left = Math.round(cx - fw / 2), top = Math.round(cy - fh / 2);
    const framed = await sharp({ create: { width: fw, height: fh, channels: 4, background: "#ffffff" } })
      .composite([{ input: await sharp(src).resize(pw * 2, ph * 2).toBuffer(), left: pad * 2, top: pad * 2 }])
      .png()
      .toBuffer();
    const shadow = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W * 2}" height="${H * 2}"><filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="28"/></filter><rect x="${left + 12}" y="${top + 24}" width="${fw}" height="${fh}" fill="#000" fill-opacity="0.35" filter="url(#s)"/></svg>`)).png().toBuffer();
    await sharp({ create: { width: W * 2, height: H * 2, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: shadow }, { input: framed, left, top }])
      .png()
      .toFile(frame);
    // the zoom keeps the photo's middle in place (x = c - c/zoom), so the frame does not drift to the edge
    const zoomHere = `zoompan=z='${z0}+(${(z1 - z0).toFixed(3)})*on/${n}':d=${n}:x='${cx}-${cx}/zoom':y='${cy}-${cy}/zoom':s=${W}x${H}:fps=${FPS}`;
    const base = a.mood ? ["-ss", a.at.toFixed(3), "-i", a.mood] : ["-f", "lavfi", "-i", `color=c=0x2b2f36:s=${W}x${H}:r=${FPS}`];
    await run(FFMPEG, [
      "-y", "-v", "error", ...base, "-loop", "1", "-i", frame, "-filter_complex",
      `[1:v]format=rgba,${zoomHere},format=rgba[f];[0:v]scale=${W}:${H},fps=${FPS},setsar=1[m];[m][f]overlay=0:0:shortest=1,format=yuv420p[v]`,
      "-map", "[v]", ...enc,
    ], { maxBuffer: 1 << 24 });
    return "small";
  }
  if (w / h >= 1.25) {
    await writeFile(frame, src);
    await run(FFMPEG, ["-y", "-v", "error", "-loop", "1", "-i", frame, "-vf", `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},${zoom},setsar=1`, ...enc], { maxBuffer: 1 << 24 });
    return "wide";
  }
  // tall or square: the photo at screen height in the middle, the same photo blurred behind
  const bg = await sharp(src).resize(W, H, { fit: "cover" }).blur(40).modulate({ brightness: 0.8 }).toBuffer();
  const fg = await sharp(src).resize({ height: H, width: W, fit: "inside" }).toBuffer();
  const fm = await sharp(fg).metadata();
  await sharp(bg).composite([{ input: fg, left: Math.round((W - (fm.width ?? W)) / 2), top: Math.round((H - (fm.height ?? H)) / 2) }]).png().toFile(frame);
  await run(FFMPEG, ["-y", "-v", "error", "-loop", "1", "-i", frame, "-vf", `scale=${W * 2}:${H * 2},${zoom},setsar=1`, ...enc], { maxBuffer: 1 << 24 });
  return "tall";
}

/**
 * Screen C, C4: lay the B-roll clips over the finished video (over the person too), each fading in and out over
 * BROLL.fadeSec at its own time, and draw the subtitles of those seconds again on top (the voice and the words go on).
 */
async function brollPass(a: { video: string; out: string; clips: { file: string; at: number; dur: number }[]; subs: { file: string; from: number; to: number }[] }) {
  const { BROLL } = await import("./broll");
  const F = BROLL.fadeSec;
  // the fade-out ends ON the clip's last frame (at dur - 1/FPS), else that frame still shows the photo and the cut jumps (T44)
  const parts: string[] = [];
  let last = "0:v";
  a.clips.forEach((c, k) => {
    parts.push(
      `[${1 + k}:v]format=rgba,fade=t=in:st=0:d=${F}:alpha=1,fade=t=out:st=${(c.dur - 1 / FPS - F).toFixed(3)}:d=${F}:alpha=1,setpts=PTS-STARTPTS+${c.at.toFixed(3)}/TB[p${k}]`,
      `[${last}][p${k}]overlay=0:0:eof_action=pass[b${k}]`,
    );
    last = `b${k}`;
  });
  // the subtitles shown while a picture is up, again on top (same picture, same place, same fades as underneath)
  const windows = a.clips.map((c) => [c.at, c.at + c.dur] as const);
  const subs = a.subs.filter((sb) => windows.some(([x, y]) => sb.from < y && sb.to > x));
  subs.forEach((sb, k) => {
    const fi = 1 + a.clips.length + k;
    const on = windows.filter(([x, y]) => sb.from < y && sb.to > x).map(([x, y]) => `between(t,${x.toFixed(3)},${y.toFixed(3)})`).join("+");
    parts.push(
      `[${fi}:v]format=rgba,fade=t=in:st=${sb.from.toFixed(3)}:d=0.25:alpha=1,fade=t=out:st=${Math.max(sb.from + 0.25, sb.to - 0.25).toFixed(3)}:d=0.25:alpha=1[s${k}]`,
      `[${last}][s${k}]overlay=0:0:eof_action=pass:enable='${on}'[o${k}]`,
    );
    last = `o${k}`;
  });
  parts.push(`[${last}]format=yuv420p[v]`);
  await run(FFMPEG, [
    "-y", "-v", "error", "-i", a.video,
    ...a.clips.flatMap((c) => ["-i", c.file]),
    ...subs.flatMap((sb) => ["-loop", "1", "-t", (sb.to + 0.1).toFixed(3), "-i", sb.file]),
    "-filter_complex", parts.join(";"), "-map", "[v]", "-map", "0:a",
    "-r", String(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "copy", "-movflags", "+faststart", a.out,
  ], { maxBuffer: 1 << 24 });
}

/** Screen C (C4, C4b): the placed photos and AI pictures, laid by the rules on the real timeline, made into clips and laid over the video */
async function addBroll(a: {
  projectId: string; scenarioId: string; rows: { scene: { id: string; order: number; choice: string | null; method: string; narration: string; sound: string; originalQuote: string | null; durationSec: number } }[];
  timeline: Awaited<ReturnType<typeof talkTimeline>>; mood: string | null; video: string; dir: string; subs: { file: string; from: number; to: number }[];
}) {
  const { layBroll, sceneWords } = await import("./broll");
  const rows = await db.broll.findMany({ where: { projectId: a.projectId, scenarioId: a.scenarioId, status: "placed" } });
  const tl = a.timeline;
  if (!rows.length || !tl || tl.scenes.length !== a.rows.length) return null;
  const times = tl.scenes.map((t, i) => ({ sceneId: t.sceneId, start: t.start, dur: t.dur, audioSec: t.audioSec || t.dur, text: sceneWords(a.rows[i].scene), title: t.title }));
  const { laid, left } = layBroll(rows.map((r) => ({ id: r.id, sceneId: r.sceneId, sentence: r.sentence })), times, tl.total);
  const clips: { file: string; at: number; dur: number; shape: string; scene: number; brollId: string; kind: string }[] = [];
  for (const l of laid) {
    const r = rows.find((x) => x.id === l.id)!;
    // a photo (not held back by the family), or an AI picture the PC has drawn (C4b; one that failed leaves its place empty)
    const sh = r.kind === "photo" && r.showingId ? await db.showing.findFirst({ where: { id: r.showingId, projectId: a.projectId, OR: [{ familyOk: null }, { familyOk: true }] } }) : null;
    const src = sh?.filePath ?? (r.kind === "ai" ? r.filePath : null);
    if (!src) continue;
    const file = path.join(a.dir, `broll${clips.length}.mp4`);
    const shape = await brollClip({ file: await localPath(src), dur: l.dur, zoomIn: clips.length % 2 === 0, mood: a.mood, at: l.at, out: file });
    clips.push({ file, at: l.at, dur: l.dur, shape, scene: l.sceneNo, brollId: r.id, kind: r.kind });
  }
  if (!clips.length) return null;
  const out = path.join(a.dir, "video_broll.mp4");
  await brollPass({ video: a.video, out, clips, subs: a.subs });
  await db.event.create({
    // the pictures in this video, as the customer's 영상 확인 lists them (to take one out)
    data: { projectId: a.projectId, type: "broll_rendered", detail: { pictures: clips.map((c) => ({ id: c.brollId, kind: c.kind, scene: c.scene, at: Math.round(c.at * 10) / 10, dur: Math.round(c.dur * 10) / 10, shape: c.shape })), left: left.length } },
  });
  return out;
}

/** the card picture size the takes were made from (talk.cardPx; takes from before screen C: 480) */
async function takeCardPx(projectId: string) {
  const job = (await db.aiJob.findMany({ where: { projectId, kind: "lipsync", step: "done" }, orderBy: { updatedAt: "desc" } })).find((j) => talkOf(j)?.take);
  return job ? (talkOf(job)!.cardPx ?? 480) : CARD_PX;
}

/**
 * The customer's real voice in a scene: only the part of the recording with the quote (DEC-042 D2, 설계 1-2 3: found by word
 * times). Null: a scene without a real voice. No such part: throw, so the video stops and Tim is told (timAlert) —
 * never the whole recording, never a silent scene.
 */
export function realVoice(
  s: { order: number; sound: string; originalTellingId: string | null; originalQuote: string | null; clipTellingId: string | null; clipStartSec: number | null; clipEndSec: number | null },
  tellings: { id: string; audioPath: string | null }[],
): { file: string; start: number; end: number } | null {
  if (s.sound !== "original" || (!s.originalTellingId && !s.originalQuote?.trim())) return null;
  const file = tellings.find((x) => x.id === s.originalTellingId)?.audioPath;
  if (!file || s.clipTellingId !== s.originalTellingId || s.clipStartSec === null || s.clipEndSec === null || s.clipEndSec <= s.clipStartSec)
    throw new Error(`장면 ${s.order + 1}: 처음 녹음에서 이 말의 자리를 찾지 못했어요`);
  return { file, start: s.clipStartSec, end: s.clipEndSec };
}

/** A claim older than this is from a render that died (server restarted): it may be taken again. */
export const CLAIM_STALE_MS = 30 * 60 * 1000;

export async function renderAutoVideo(projectId: string) {
  const p = await collectProgress(projectId);
  if (!p) {
    // No approved scenario, so nothing to edit. Fail once (Tim sees it) instead of waiting
    // in "video_rendering", where the worker would pick it up again every 2 seconds.
    await db.project.update({ where: { id: projectId, erasedAt: null }, data: { status: "video_failed", renderClaimAt: null } });
    await db.event.create({ data: { projectId, type: "video_failed", detail: { error: "확정된 장면(시나리오)이 없어요" } } });
    return;
  }
  await db.project.update({ where: { id: projectId, erasedAt: null }, data: { status: "video_rendering" } });
  // On Vercel: no ffmpeg and only a few minutes per call. "video_rendering" is the request;
  // the Mac worker (scripts/worker.ts) renders it.
  if (onVercel()) {
    await db.event.create({ data: { projectId, type: "render_wanted" } });
    return;
  }
  // Tim 2026-12-04: on the Mac both the site (after a button) and the worker (it sees
  // "video_rendering") start a render, so every video was made twice. Whoever takes the claim
  // first renders; the other one leaves it.
  const claimed = await db.project.updateMany({
    where: {
      id: projectId,
      status: "video_rendering",
      OR: [{ renderClaimAt: null }, { renderClaimAt: { lt: new Date(Date.now() - CLAIM_STALE_MS) } }],
    },
    data: { renderClaimAt: new Date() },
  });
  if (claimed.count === 0) return { busy: true as const };
  const dir = await mkdtemp(path.join(os.tmpdir(), "sayandkeep-render-"));
  try {
    const [showings, tellings, plan] = await Promise.all([
      db.showing.findMany({ where: { projectId } }),
      db.telling.findMany({ where: { projectId } }),
      db.plan.findFirst({ where: { projectId, status: "confirmed" }, orderBy: { version: "desc" } }),
    ]);
    const title = plan?.chosenTitle ?? "";
    const segments: string[] = [];
    const durs: number[] = [];
    // DEC-038 ② 말하는 영상 (T22 v02): the speaking card at the bottom right, big subtitles on the left
    const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
    const talking = project.videoKind === "talking";
    let talkKit: { shadow: string; mask: string; card: string | null } | null = null;
    if (talking) {
      const shadow = path.join(dir, "card_shadow.png");
      const mask = path.join(dir, "card_mask.png");
      await writeFile(shadow, cardShadowPng(W, H));
      await writeFile(mask, cardMaskPng());
      const cardFile = project.talkCardPath ?? (project.lookPhotoId ? showings.find((x) => x.id === project.lookPhotoId)?.filePath : null);
      let card: string | null = null;
      if (cardFile) {
        card = path.join(dir, "card.png");
        // screen C: the still card at the size the takes were made from (scaled to 840 in the edit like them), so a take does not look softer than the photo it starts and ends on
        const px = LAYOUT_C ? await takeCardPx(projectId) : CARD_BOX.size;
        await writeFile(card, await sharp(await readFile(await localPath(cardFile))).rotate().resize(px, px, { fit: "cover", position: "north" }).flatten({ background: "#ffffff" }).png().toBuffer());
      }
      talkKit = { shadow, mask, card };
    }
    // ② in takes (T24): the scene lengths come from the same timeline the takes were made on
    const tl = talkKit?.card ? await talkTimeline(projectId) : null;
    const takeJobs = tl?.takes.length
      ? (await db.aiJob.findMany({ where: { projectId, kind: "lipsync", step: "done" }, orderBy: { updatedAt: "desc" } })).filter((j) => talkOf(j)?.take)
      : [];
    const takeMode = !!(tl && tl.span && tl.scenes.length === p.rows.length && takeJobs.length);
    const noShadow = path.join(dir, "no_shadow.png");
    if (takeMode) await writeFile(noShadow, png(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"></svg>`));
    // Screen C (TALK_LAYOUT=c): one mood video behind the whole story instead of a picture per scene — the mood the
    // scenario chose (C3), changing at most twice with a 2 s dissolve. No library (drive not there) = the scene pictures.
    let mood: string | null = null;
    if (talkKit && LAYOUT_C) {
      const timeline = tl ?? (await talkTimeline(projectId));
      const total = timeline?.total;
      const plan = await scenarioMood(p.scenario.id);
      const main = moodClip(plan.main, projectId);
      if (main && total) {
        // a change starts with its scene, on the timeline the scenes are laid on (exact with takes, close without)
        const starts = timeline && timeline.scenes.length === p.rows.length ? new Map(timeline.scenes.map((x) => [x.sceneId, x.start])) : null;
        const parts: { clip: MoodClip; at: number; scene?: number }[] = [{ clip: main, at: 0 }];
        for (const c of plan.changes) {
          const clip = moodClip(c.mood, projectId);
          const at = starts?.get(c.sceneId);
          if (clip && at !== undefined && at > parts[parts.length - 1].at + MOOD_CHANGE_SEC && at < total - MOOD_CHANGE_SEC) parts.push({ clip, at, scene: c.scene });
        }
        mood = path.join(dir, "mood.mp4");
        await moodTrack(parts, total + 10, mood);
        const changes = parts.slice(1).map((x) => ({ scene: x.scene, mood: x.clip.mood, clip: x.clip.id, at: Math.round(x.at * 10) / 10 }));
        await db.event.create({ data: { projectId, type: "mood_background", detail: { mood: main.mood, clip: main.id, by: plan.by, changes, seconds: Math.round(total) } } });
      }
    }

    const subAbs: { file: string; from: number; to: number }[] = []; // screen C: every subtitle, in video seconds (for the B-roll)
    for (const [i, r] of p.rows.entries()) {
      const s = r.scene;
      const seg = path.join(dir, `seg${String(i).padStart(2, "0")}.mp4`);

      // Sound: narration asset, or the customer's real voice, or silence.
      let audio: string | null = null;
      if (r.narrationAsset) audio = await localPath(r.narrationAsset.filePath);
      else {
        const real = realVoice(s, tellings);
        if (real) {
          audio = path.join(dir, `clip${String(i).padStart(2, "0")}.m4a`);
          await cutAudio(await localPath(real.file), real.start, real.end, audio);
        }
      }
      const audioSec = audio ? await duration(audio) : 0;
      // 이야기 그림 영상 (Tim 2026-12-16): the silence around the words is left out, so the next cut follows at once
      const edges = audio && !talking ? (speechEdges(await loudness(audio)) ?? { start: 0, end: audioSec }) : null;
      // ② the scene lasts as long as the customer's reading (else the talking face freezes on its last frame)
      const dur = takeMode
        ? tl!.scenes[i].dur
        : !talking
          ? sceneSeconds({ planned: s.durationSec, voice: edges ? edges.end - edges.start : 0, card: s.choice === "title_card" })
          : audio && s.choice !== "title_card" ? Math.max(audioSec + 0.8, 2.5) : Math.max(s.durationSec, audioSec + 0.8, 2.5);
      const first = i === 0;
      const lastScene = i === p.rows.length - 1;
      const len = dur + (lastScene ? 0 : CROSSFADE_SEC); // the tail the next scene fades in over
      const at = durs.reduce((a, b) => a + b, 0); // where this scene starts in the video (joinScenes lays them so)
      durs.push(dur);

      // Picture: title card, the customer's photo, or the collected picture/clip.
      let visual: string;
      let isVideo = false;
      let still = false;
      const media = ((s.choiceShowingIds as string[] | null) ?? [])
        .map((id) => showings.find((x) => x.id === id && x.familyOk !== false))
        .find(Boolean);
      if (s.choice === "title_card") {
        visual = path.join(dir, `title${i}.png`);
        await writeFile(visual, titleCard(cardText(s.visual, i === 0 || !talking ? title || project.topic || "" : "")));
        still = true;
      } else if (s.choice === "customer_media" && media) {
        visual = await localPath(media.filePath);
        isVideo = media.mime.startsWith("video/");
      } else if (s.choice === "mood" && !mood) {
        visual = path.join(dir, `plain${i}.png`);
        await writeFile(visual, png(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5d7088"/><stop offset="1" stop-color="#c9b9a6"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`));
        still = true;
      } else if (r.latestVisual && r.latestVisual.status === "ok") {
        visual = await localPath(r.latestVisual.filePath);
        isVideo = r.latestVisual.mime.startsWith("video/");
      } else if (!mood) {
        // never a video without one of its pictures (Tim 2026-12-16): it stops and Tim is told (timAlert)
        throw new Error(`장면 ${i + 1}: 그림이 없어요`);
      } else {
        visual = path.join(dir, `missing${i}.png`);
        await writeFile(visual, titleCard(`장면 ${i + 1}`));
        still = true;
      }

      const words = s.sound === "original" ? (s.originalQuote ?? "") : s.sound === "narration" ? s.narration : "";
      // screen C: the scene shows its stretch of the one mood video (title cards stay as they are)
      const bg = mood && s.choice !== "title_card" ? { visual: mood, isVideo: true, still: false, bgAt: at } : null;
      if (bg) ({ visual, isVideo, still } = bg);
      if (takeMode && talkKit && s.choice !== "title_card") {
        // background + subtitles only; the person is laid over the joined video (overlayPerson)
        const shown = await talkingSegment({ dir, i, seg, talks: [], visual, isVideo, still, audio, audioSec, dur, words, kit: { ...talkKit, shadow: noShadow, card: null }, len, fadeIn: first, fadeOut: lastScene, bgAt: bg?.bgAt });
        subAbs.push(...shown.map((x) => ({ file: x.file, from: at + x.from, to: at + x.to })));
        segments.push(seg);
        continue;
      }
      if (talkKit && s.choice !== "title_card") {
        const assets = await db.sceneAsset.findMany({ where: { sceneId: s.id, kind: "talk", status: "ok" }, orderBy: { originalName: "asc" } });
        const jobs = await db.aiJob.findMany({ where: { sceneId: s.id, kind: "lipsync", step: "done" }, orderBy: { updatedAt: "desc" } });
        const talks: { file: string; start: number; dur: number; lead: number; tail: number }[] = [];
        let pieceAt = 0;
        for (const t of assets) {
          const file = await localPath(t.filePath);
          const part = Number(t.originalName?.match(/talk_p(\d+)/)?.[1] ?? 0);
          const info = jobs.map(talkOf).find((x) => x?.part === part);
          const start = info?.start ?? pieceAt;
          const piece = info?.dur ?? (await duration(file));
          talks.push({ file, start, dur: piece, lead: info?.lead ?? 0, tail: info?.tail ?? 0 });
          pieceAt = start + piece;
        }
        const shown = await talkingSegment({ dir, i, seg, talks, visual, isVideo, still, audio, audioSec, dur, words, kit: talkKit, len, fadeIn: first, fadeOut: lastScene, bgAt: bg?.bgAt });
        subAbs.push(...shown.map((x) => ({ file: x.file, from: at + x.from, to: at + x.to })));
        segments.push(seg);
        continue;
      }
      const caps: { file: string; from: number; to: number }[] = [];
      for (const [k, sc] of captionScreens(words, dur).entries()) {
        const file = path.join(dir, `cap${i}_${k}.png`);
        await writeFile(file, caption(sc.lines));
        caps.push({ file, from: sc.from, to: sc.to });
      }
      if (isVideo) visual = await longerClip(visual, len, path.join(dir, `long${i}.mp4`));

      const frames = Math.ceil(len * FPS);
      const cover = `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2}`;
      const base = isVideo
        ? `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1[c0]`
        : still
          ? `[0:v]scale=${W}:${H},fps=${FPS},setsar=1[c0]`
          : `[0:v]${cover},${zoompan(i, len, frames, W, H, FPS)},setsar=1[c0]`;
      const filter = [
        base,
        // the last caption stays while the next scene fades in over it
        ...caps.map((c, k) => `[c${k}][${2 + k}:v]overlay=0:0:enable='gte(t,${c.from})${k < caps.length - 1 ? `*lt(t,${c.to})` : ""}'[c${k + 1}]`),
        `[c${caps.length}]${blackFades(len, first, lastScene)}format=yuv420p[v]`,
        `[1:a]${edges ? `atrim=${edges.start.toFixed(3)}:${edges.end.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.02,` : ""}aresample=48000,apad,atrim=0:${len.toFixed(2)}[a]`,
      ].join(";");
      const inputs = [
        ...(isVideo ? ["-stream_loop", "-1", "-i", visual] : still ? ["-loop", "1", "-i", visual] : ["-i", visual]),
        ...(audio ? ["-i", audio] : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]),
        ...caps.flatMap((c) => ["-loop", "1", "-i", c.file]),
      ];
      await run(FFMPEG, [
        "-y", "-v", "error", ...inputs,
        "-filter_complex", filter, "-map", "[v]", "-map", "[a]",
        "-t", len.toFixed(2), "-r", String(FPS),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-c:a", "aac", "-ac", "2", "-ar", "48000", seg,
      ], { maxBuffer: 1 << 24 });
      segments.push(seg);
    }

    let out = path.join(dir, "video.mp4");
    await joinScenes(segments, durs, out);
    if (takeMode && tl?.span && talkKit?.card) {
      const takes: { file: string; start: number; dur: number; lead: number }[] = [];
      for (const t of tl.takes) {
        const job = takeJobs.find((j) => {
          const x = talkOf(j)!;
          return x.part === t.part && Math.abs(x.start - t.start) < 0.01 && Math.abs(x.dur - t.dur) < 0.01;
        });
        const asset = job && (await db.sceneAsset.findFirst({ where: { sceneId: t.sceneId, kind: "talk", status: "ok", originalName: `talk_p${String(t.part).padStart(2, "0")}.mp4` }, orderBy: { createdAt: "desc" } }));
        // a take that is missing (or made for another timeline) leaves the still photo there
        if (job && asset) takes.push({ file: await localPath(asset.filePath), start: t.start, dur: t.dur, lead: talkOf(job)!.lead ?? 0 });
      }
      const withPerson = path.join(dir, "video_person.mp4");
      await overlayPerson({ video: out, out: withPerson, shadow: talkKit.shadow, mask: talkKit.mask, card: talkKit.card, span: tl.span, takes });
      out = withPerson;
    }
    // Screen C (C4): the customer's photos, full screen for a few seconds on their sentences (over the person)
    if (talkKit && LAYOUT_C) {
      const withBroll = await addBroll({ projectId, scenarioId: p.scenario.id, rows: p.rows, timeline: tl ?? (await talkTimeline(projectId)), mood, video: out, dir, subs: subAbs });
      if (withBroll) out = withBroll;
    }
    const rel = await saveFile(projectId, "video/mp4", await readFile(out));
    const seconds = Math.round(await duration(out));
    // Tim 2026-12-06: 7-step stories — the video goes to the customer's 6 영상 확인 at once, without Tim's check.
    // "video_sent" starts the 7-day clock (lib/autoApprove.ts); Tim gets the "영상 확인 부탁" text to send.
    const direct = p.project.making === "v4" && p.project.steps7;
    await stopIfErased(projectId, [rel]);
    await db.project.update({
      where: { id: projectId, erasedAt: null },
      data: { autoVideoPath: rel, status: direct ? "video_customer_review" : "video_tim_review", videoComment: null, renderClaimAt: null },
    });
    await db.event.create({ data: { projectId, type: "video_rendered", detail: { seconds, scenes: segments.length } } });
    if (direct) {
      await db.event.create({ data: { projectId, type: "video_sent", detail: { auto: true } } });
      const { addText } = await import("./texts");
      await addText(projectId, "video_check").catch(() => null);
    }
    return { rel, seconds };
  } catch (error) {
    await db.project.update({ where: { id: projectId, erasedAt: null }, data: { status: "video_failed", renderClaimAt: null } });
    await db.event.create({
      data: { projectId, type: "video_failed", detail: { error: error instanceof Error ? error.message.slice(0, 500) : "unknown" } },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
