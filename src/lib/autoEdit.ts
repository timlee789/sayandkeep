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
import { cutAudio } from "./ownVoice";
import sharp from "sharp";
import { CARD_BOX, cardMaskPng, cardShadowPng, subtitlePng, subtitleScreens, talkOf, talkTimeline } from "./talking";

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
    ...(isVideo ? ["-stream_loop", "-1", "-i", visual] : still ? ["-loop", "1", "-i", visual] : ["-i", visual]),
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

/** A claim older than this is from a render that died (server restarted): it may be taken again. */
export const CLAIM_STALE_MS = 30 * 60 * 1000;

export async function renderAutoVideo(projectId: string) {
  const p = await collectProgress(projectId);
  if (!p) {
    // No approved scenario, so nothing to edit. Fail once (Tim sees it) instead of waiting
    // in "video_rendering", where the worker would pick it up again every 2 seconds.
    await db.project.update({ where: { id: projectId }, data: { status: "video_failed", renderClaimAt: null } });
    await db.event.create({ data: { projectId, type: "video_failed", detail: { error: "확정된 장면(시나리오)이 없어요" } } });
    return;
  }
  await db.project.update({ where: { id: projectId }, data: { status: "video_rendering" } });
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
        await writeFile(card, await sharp(await readFile(await localPath(cardFile))).rotate().resize(CARD_BOX.size, CARD_BOX.size, { fit: "cover", position: "north" }).flatten({ background: "#ffffff" }).png().toBuffer());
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

    for (const [i, r] of p.rows.entries()) {
      const s = r.scene;
      const seg = path.join(dir, `seg${String(i).padStart(2, "0")}.mp4`);

      // Sound: narration asset, or the customer's real voice, or silence.
      let audio: string | null = null;
      if (r.narrationAsset) audio = await localPath(r.narrationAsset.filePath);
      else if (s.sound === "original" && s.originalTellingId) {
        const t = tellings.find((x) => x.id === s.originalTellingId);
        if (t?.audioPath) audio = await localPath(t.audioPath);
        // DEC-042 D2 (설계 1-2 3): only the part of the recording with the quote (found by word times), not all of it
        if (audio && s.clipTellingId === s.originalTellingId && s.clipStartSec !== null && s.clipEndSec !== null && s.clipEndSec > s.clipStartSec) {
          const clip = path.join(dir, `clip${String(i).padStart(2, "0")}.m4a`);
          await cutAudio(audio, s.clipStartSec, s.clipEndSec, clip);
          audio = clip;
        }
      }
      const audioSec = audio ? await duration(audio) : 0;
      // ② the scene lasts as long as the customer's reading (else the talking face freezes on its last frame)
      const dur = takeMode
        ? tl!.scenes[i].dur
        : talkKit && audio && s.choice !== "title_card" ? Math.max(audioSec + 0.8, 2.5) : Math.max(s.durationSec, audioSec + 0.8, 2.5);
      const first = i === 0;
      const lastScene = i === p.rows.length - 1;
      const len = dur + (lastScene ? 0 : CROSSFADE_SEC); // the tail the next scene fades in over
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
        await writeFile(visual, titleCard(cardText(s.visual, i === 0 ? title || project.topic || "" : "")));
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
      if (takeMode && talkKit && s.choice !== "title_card") {
        // background + subtitles only; the person is laid over the joined video (overlayPerson)
        await talkingSegment({ dir, i, seg, talks: [], visual, isVideo, still, audio, audioSec, dur, words, kit: { ...talkKit, shadow: noShadow, card: null }, len, fadeIn: first, fadeOut: lastScene });
        segments.push(seg);
        continue;
      }
      if (talkKit && s.choice !== "title_card") {
        const assets = await db.sceneAsset.findMany({ where: { sceneId: s.id, kind: "talk", status: "ok" }, orderBy: { originalName: "asc" } });
        const jobs = await db.aiJob.findMany({ where: { sceneId: s.id, kind: "lipsync", step: "done" }, orderBy: { updatedAt: "desc" } });
        const talks: { file: string; start: number; dur: number; lead: number; tail: number }[] = [];
        let at = 0;
        for (const t of assets) {
          const file = await localPath(t.filePath);
          const part = Number(t.originalName?.match(/talk_p(\d+)/)?.[1] ?? 0);
          const info = jobs.map(talkOf).find((x) => x?.part === part);
          const start = info?.start ?? at;
          const piece = info?.dur ?? (await duration(file));
          talks.push({ file, start, dur: piece, lead: info?.lead ?? 0, tail: info?.tail ?? 0 });
          at = start + piece;
        }
        await talkingSegment({ dir, i, seg, talks, visual, isVideo, still, audio, audioSec, dur, words, kit: talkKit, len, fadeIn: first, fadeOut: lastScene });
        segments.push(seg);
        continue;
      }
      const cap = path.join(dir, `cap${i}.png`);
      await writeFile(cap, words ? caption(words) : png(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"></svg>`));

      const frames = Math.ceil(len * FPS);
      const cover = `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2}`;
      const base = isVideo
        ? `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1[bg]`
        : still
          ? `[0:v]scale=${W}:${H},fps=${FPS},setsar=1[bg]`
          : `[0:v]${cover},zoompan=z='min(zoom+0.0007,1.12)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${FPS},setsar=1[bg]`;
      const filter = [
        base,
        `[bg][1:v]overlay=0:0,${blackFades(len, first, lastScene)}format=yuv420p[v]`,
        `[2:a]aresample=48000,apad,atrim=0:${len.toFixed(2)}[a]`,
      ].join(";");
      const inputs = [
        ...(isVideo ? ["-stream_loop", "-1", "-i", visual] : still ? ["-loop", "1", "-i", visual] : ["-i", visual]),
        "-loop", "1", "-i", cap,
        ...(audio ? ["-i", audio] : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]),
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
    const rel = await saveFile(projectId, "video/mp4", await readFile(out));
    const seconds = Math.round(await duration(out));
    // Tim 2026-12-06: 7-step stories — the video goes to the customer's 6 영상 확인 at once, without Tim's check.
    // "video_sent" starts the 7-day clock (lib/autoApprove.ts); Tim gets the "영상 확인 부탁" text to send.
    const direct = p.project.making === "v4" && p.project.steps7;
    await db.project.update({
      where: { id: projectId },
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
    await db.project.update({ where: { id: projectId }, data: { status: "video_failed", renderClaimAt: null } });
    await db.event.create({
      data: { projectId, type: "video_failed", detail: { error: error instanceof Error ? error.message.slice(0, 500) : "unknown" } },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
