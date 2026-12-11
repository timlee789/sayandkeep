import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { Resvg } from "@resvg/resvg-js";
import { db } from "../db";
import { localPath, saveFile } from "../storage";
import { asAsk, chapterSec, shotSec, timeOrder, type Chapter, type Plan, type Shot } from "./common";
import { ff, H264, probe, workDir } from "./media";
import { proxyFile } from "./look";
import { tripDates } from "./plan";
import { EDIT_RULES } from "./rules";

/**
 * 5절 초안 렌더 (T48 06_render) and 9절 완성 렌더.
 *   draft: 720p from the light copies, place sound + music — for the edit check
 *   final: 1080p from the originals. DEC-052 / RULES v1 4절: music only by default; the one title (customer's words,
 *          2.5 s); no chapter names or other words on the picture; hard cuts with a 0.5 s dissolve only where the day
 *          changes; a slow fade to black at the end (no ending card unless EDIT_RULES.endCard). Only when the customer
 *          added a voice: the chapter voices in the quiet ("music") shots, music and place sound lowered under them,
 *          and voice subtitles only if the customer turned them on.
 * Every shot is made as its own piece (picture fitted to 16:9: a tall phone video sits in the middle of a blurred
 * copy of itself), the pieces are joined, then one pass adds the words (title, chapter names, subtitles) and the sound.
 * Not done (설계 15절, later): shake fixing, brightness, 4K, vertical shorts.
 */
const FONT = process.env.CAPTION_FONT || "/System/Library/Fonts/AppleSDGothicNeo.ttc";
const FAMILY = process.env.CAPTION_FONT_FAMILY || "Apple SD Gothic Neo";
const MUSIC_DIR = path.join(process.cwd(), "assets", "music");
const END_SEC = 4;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type Size = { W: number; H: number };

/** White words with a shadow on a transparent W×H picture (or on black for the ending card). */
function textPng(text: string, size: number, yFrac: number, { W, H }: Size, box = false) {
  const lines = text.split("\n");
  const lh = size * 1.35;
  const y = H * yFrac - ((lines.length - 1) * lh) / 2;
  const t = (dx: number, fill: string, op = 1) =>
    lines.map((l, i) => `<text x="${W / 2 + dx}" y="${y + i * lh + dx}" font-size="${size}" fill="${fill}" fill-opacity="${op}" text-anchor="middle" font-family="${FAMILY}" font-weight="600">${esc(l)}</text>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${box ? `<rect width="100%" height="100%" fill="#000"/>` : ""}${t(Math.max(2, size / 22), "#000", 0.6)}${t(0, "#fff")}</svg>`;
  return new Resvg(svg, { font: { fontFiles: [FONT], loadSystemFonts: false, defaultFontFamily: FAMILY } }).render().asPng();
}

/** 9절 voice subtitles: at the bottom, up to 2 lines of about 20 characters. */
function subPng(lines: string[], { W, H }: Size) {
  const size = Math.round(H * 0.058);
  const lh = size * 1.3;
  const top = H * 0.86 - (lines.length - 1) * lh;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${lines
    .map(
      (l, i) =>
        `<text x="${W / 2}" y="${top + i * lh}" font-size="${size}" font-weight="700" fill="#fff" stroke="#1c1917" stroke-opacity="0.7" stroke-width="${Math.round(size / 11)}" paint-order="stroke" stroke-linejoin="round" text-anchor="middle" font-family="${FAMILY}">${esc(l)}</text>`,
    )
    .join("")}</svg>`;
  return new Resvg(svg, { font: { fontFiles: [FONT], loadSystemFonts: false, defaultFontFamily: FAMILY } }).render().asPng();
}

function wrap(text: string, max = 20) {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if ((line + " " + w).trim().length > max && line) {
      out.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out;
}
/** Sentences → screens of ≤2 lines, each shown for its share of the voice. */
export function subScreens(text: string, sec: number) {
  const screens: string[][] = [];
  for (const sent of text.split(/(?<=[.!?…。])\s+/).filter(Boolean)) {
    const lines = wrap(sent);
    for (let i = 0; i < lines.length; i += 2) screens.push(lines.slice(i, i + 2));
  }
  const chars = screens.map((s) => s.join("").length || 1);
  const sum = chars.reduce((a, b) => a + b, 0) || 1;
  let t = 0;
  return screens.map((s, i) => {
    const d = (sec * chars[i]) / sum;
    const o = { lines: s, from: t, to: t + d };
    t += d;
    return o;
  });
}

/** A photo on a 16:9 picture (blurred copy behind when it is not 16:9). */
async function photoFrame(src: string, out: string, { W, H }: Size) {
  const fg = await sharp(src).rotate().resize({ width: W, height: H, fit: "inside" }).toBuffer();
  const bg = await sharp(src).rotate().resize({ width: W, height: H, fit: "cover" }).blur(30).modulate({ brightness: 0.7 }).toBuffer();
  await sharp(bg).composite([{ input: fg, gravity: "center" }]).jpeg({ quality: 92 }).toFile(out);
}

const near169 = (w: number, h: number) => w > 0 && h > 0 && Math.abs(w / h - 16 / 9) < 0.06;

type Piece = { file: string; sec: number; shot: Shot; chapter: number };

async function shotPiece(projectId: string, s: Shot, final: boolean, size: Size, out: string) {
  const { W, H } = size;
  const dur = shotSec(s);
  const fps = "30000/1001";
  const afade = `afade=t=in:d=0.15,afade=t=out:st=${Math.max(0, dur - 0.2).toFixed(2)}:d=0.2`;
  const vol = s.sound === "original" ? 1.0 : EDIT_RULES.placeSoundUnderMusic;
  const z = s.kind === "travel" ? EDIT_RULES.travelZoom : 1; // RULES 3-8: dashboard and glare out of the picture
  if (s.photo) {
    const proxy = await proxyFile(projectId, s.clip, true);
    const frame = `${out}.jpg`;
    await photoFrame(proxy, frame, { W: W * 2, H: H * 2 }); // twice the size: the slow push-in stays sharp
    const frames = Math.round(dur * 29.97);
    await ff([
      "-loop", "1", "-t", dur.toFixed(2), "-i", frame,
      "-f", "lavfi", "-t", dur.toFixed(2), "-i", "anullsrc=r=48000:cl=stereo",
      "-filter_complex", `[0:v]zoompan=z='1+0.06*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${fps},format=yuv420p[v]`,
      "-map", "[v]", "-map", "1:a", "-t", dur.toFixed(2), ...H264, "-b:v", final ? "10M" : "4M", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", out,
    ]);
    return;
  }
  const c = await db.clip.findUniqueOrThrow({ where: { id: s.clip } });
  const src = final ? await localPath(c.key) : await proxyFile(projectId, s.clip, false);
  const info = await probe(src);
  const w = c.width ?? info.width;
  const h = c.height ?? info.height;
  const vf = near169(w, h)
    ? `[0:v]scale=${Math.round((W * z) / 2) * 2}:${Math.round((H * z) / 2) * 2}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},format=yuv420p,setsar=1[v]`
    : `[0:v]split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=30:2,eq=brightness=-0.08[bg];[b]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,fps=${fps},format=yuv420p,setsar=1[v]`;
  const audio = info.hasAudio ? `[0:a]volume=${vol},${afade},aresample=48000,aformat=channel_layouts=stereo[a]` : `anullsrc=r=48000:cl=stereo,atrim=0:${dur.toFixed(2)}[a]`;
  await ff([
    "-ss", s.in.toFixed(2), "-t", dur.toFixed(2), "-i", src,
    "-filter_complex", `${vf};${audio}`,
    "-map", "[v]", "-map", "[a]", "-t", dur.toFixed(2), ...H264, "-b:v", final ? "10M" : "4M", "-c:a", "aac", "-b:a", "160k", out,
  ]);
}

export type ChapterVoice = { file: string; sec: number; text: string };

/**
 * 9절 맞추기: a chapter whose voice is longer than its longest run of quiet shots gets spare shots (as quiet
 * shots, in time order) until it fits or the spares run out. Returns the plan to render and where each voice starts.
 */
export function fitVoices(plan: Plan, voices: Map<number, ChapterVoice>) {
  const chapters: Chapter[] = plan.chapters.map((c) => ({ ...c, shots: [...c.shots], spare: [...c.spare] }));
  const longestRun = (c: Chapter) => {
    let best = { from: 0, sec: 0 };
    let t = 0;
    let runFrom = 0;
    let run = 0;
    for (const s of c.shots) {
      if (s.sound === "music") {
        if (!run) runFrom = t;
        run += shotSec(s);
        if (run > best.sec) best = { from: runFrom, sec: run };
      } else run = 0;
      t += shotSec(s);
    }
    return best;
  };
  const notes: string[] = [];
  for (const [i, v] of voices) {
    const c = chapters[i];
    if (!c) continue;
    while (longestRun(c).sec < v.sec + 0.8 && c.spare.length) {
      const add = c.spare.shift()!;
      c.shots.push({ ...add, sound: "music" });
      c.shots.sort((a, b) => a.at.localeCompare(b.at));
    }
    if (longestRun(c).sec < v.sec + 0.8) notes.push(`${i + 1}장 목소리가 조용한 곳보다 길어 현장 말소리와 조금 겹침`);
  }
  const out = timeOrder({ ...plan, chapters });
  // timeOrder may reorder chapters only when order is "time" — they were in time order already, so indexes hold
  const starts = new Map<number, number>();
  let t = 0;
  out.chapters.forEach((c, i) => {
    if (voices.has(i)) starts.set(i, t + longestRun(c).from + 0.4);
    t += chapterSec(c);
  });
  return { plan: out, starts, notes };
}

/** between() sums for a list of [from, to] — 1 inside any, 0 outside (the windows never overlap). */
const inAny = (w: [number, number][]) => (w.length ? w.map(([a, b]) => `between(t,${a.toFixed(2)},${b.toFixed(2)})`).join("+") : "0");

export async function renderPlan(projectId: string, planId: string, mode: "draft" | "final", voices = new Map<number, ChapterVoice>(), log: (m: string) => void = () => {}) {
  const row = await db.editPlan.findUniqueOrThrow({ where: { id: planId }, include: { project: true } });
  const final = mode === "final";
  const size: Size = final ? { W: 1920, H: 1080 } : { W: 1280, H: 720 };
  const ask = asAsk(row.project.clipAsk);
  const tz = ask?.tz || process.env.CLIPS_TZ || "America/New_York";
  const fitted = final ? fitVoices(row.json as Plan, voices) : { plan: row.json as Plan, starts: new Map<number, number>(), notes: [] as string[] };
  const plan = fitted.plan;
  const dir = await workDir(projectId, `render/${row.version}-${mode}`);

  // 1. one piece per shot (3 at a time)
  const pieces: Piece[] = [];
  // a piece is named by what is in it, so a later render (another voice, other spares) never picks up a wrong one
  const pieceName = (s: Shot) => createHash("sha1").update(JSON.stringify([s.clip, s.in, s.out, s.sound, s.kind ?? "", s.photo ?? false])).digest("hex").slice(0, 16);
  plan.chapters.forEach((c, ci) => c.shots.forEach((s) => pieces.push({ file: path.join(dir, `p_${pieceName(s)}.mp4`), sec: shotSec(s), shot: s, chapter: ci })));
  let next = 0;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (next < pieces.length) {
        const p = pieces[next++];
        if (!existsSync(p.file)) await shotPiece(projectId, p.shot, final, size, p.file);
      }
    }),
  );
  log(`토막 ${pieces.length}개`);

  // 2. the ending card (off by default: RULES 4-4, no words but the title)
  let endMp4 = "";
  if (EDIT_RULES.endCard) {
    const endPng = path.join(dir, "end.png");
    const when = tripDates(plan, tz);
    const endLines = [plan.title, when, ask?.name ? ask.name : ""].filter(Boolean).join("\n");
    const endImg = await sharp(textPng(endLines, Math.round(size.H * 0.06), 0.46, size, true))
      .composite([{ input: textPng("SayAndKeep", Math.round(size.H * 0.028), 0.9, size), blend: "over" }])
      .png()
      .toBuffer();
    await writeFile(endPng, endImg);
    endMp4 = path.join(dir, "end.mp4");
    await ff([
      "-loop", "1", "-t", String(END_SEC), "-i", endPng, "-f", "lavfi", "-t", String(END_SEC), "-i", "anullsrc=r=48000:cl=stereo",
      "-vf", `fps=30000/1001,format=yuv420p,setsar=1,fade=t=in:st=0:d=0.5,fade=t=out:st=${END_SEC - 0.6}:d=0.6`,
      ...H264, "-b:v", "4M", "-c:a", "aac", "-b:a", "160k", "-t", String(END_SEC), endMp4,
    ]);
  }

  // 3. join: hard cuts inside a day, a short dissolve where the day changes (RULES 3-6)
  const dayOf = (p: Piece) => p.shot.day ?? new Date(p.shot.at).toLocaleDateString("sv-SE", { timeZone: tz });
  const groups: Piece[][] = [];
  for (const p of pieces) {
    const g = groups.at(-1);
    if (g && dayOf(g[0]) === dayOf(p)) g.push(p);
    else groups.push([p]);
  }
  const D = groups.length > 1 ? EDIT_RULES.dayDissolveSec : 0;
  const joined = path.join(dir, "joined.mp4");
  const concat = async (files: string[], out: string) => {
    const list = `${out}.txt`;
    await writeFile(list, files.map((f) => `file '${f}'`).join("\n"));
    await ff(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", out]);
  };
  if (!D) await concat([...pieces.map((p) => p.file), ...(endMp4 ? [endMp4] : [])], joined);
  else {
    const dayFiles: string[] = [];
    for (const [i, g] of groups.entries()) {
      const f = path.join(dir, `day${i}.mp4`);
      await concat([...g.map((p) => p.file), ...(endMp4 && i === groups.length - 1 ? [endMp4] : [])], f);
      dayFiles.push(f);
    }
    const lens = await Promise.all(dayFiles.map(async (f) => (await probe(f)).duration));
    let vfc = "";
    let afc = "";
    let off = 0;
    for (let i = 1; i < dayFiles.length; i++) {
      off += lens[i - 1] - D;
      const vin = i === 1 ? "[0:v]" : `[x${i - 1}]`;
      const ain = i === 1 ? "[0:a]" : `[y${i - 1}]`;
      vfc += `${vin}[${i}:v]xfade=transition=fade:duration=${D}:offset=${off.toFixed(3)}[x${i}];`;
      afc += `${ain}[${i}:a]acrossfade=d=${D}[y${i}];`;
    }
    const n = dayFiles.length - 1;
    await ff([...dayFiles.flatMap((f) => ["-i", f]), "-filter_complex", (vfc + afc).replace(/;$/, ""), "-map", `[x${n}]`, "-map", `[y${n}]`, ...H264, "-b:v", final ? "10M" : "4M", "-c:a", "aac", "-b:a", "192k", joined]);
  }
  // where every piece starts now (each day change pulls what follows D seconds earlier)
  const starts: number[] = [];
  const cuts: number[] = []; // times (before the dissolves) where a day changes
  {
    let t = 0;
    let raw = 0;
    for (const [i, p] of pieces.entries()) {
      if (i > 0 && dayOf(pieces[i - 1]) !== dayOf(p)) {
        t -= D;
        cuts.push(raw);
      }
      starts.push(t);
      t += p.sec;
      raw += p.sec;
    }
  }
  const shift = (x: number) => x - D * cuts.filter((c) => c <= x).length;
  const total = (await probe(joined)).duration;
  const body = total - (endMp4 ? END_SEC : 0);

  // 4. words: the one title (RULES 4-4); chapter names only if EDIT_RULES.onlyTitleText is off; voice subtitles
  //    only when the customer turned them on (DEC-052)
  type Over = { png: string; from: number; to: number };
  const overs: Over[] = [];
  const titlePng = path.join(dir, "title.png");
  await writeFile(titlePng, textPng(plan.title, Math.round(size.H * 0.085), 0.47, size));
  overs.push({ png: titlePng, from: 0.3, to: Math.min(0.3 + EDIT_RULES.titleSec, body) });
  if (!EDIT_RULES.onlyTitleText) {
    let t = 0;
    for (const [ci, c] of plan.chapters.entries()) {
      const f = path.join(dir, `ch${ci}.png`);
      await writeFile(f, textPng(c.label, Math.round(size.H * 0.053), 0.86, size));
      const st = ci === 0 ? Math.min(4.0, Math.max(0.2, chapterSec(c) - 3)) : t + 0.2;
      overs.push({ png: f, from: st, to: Math.min(st + 2.8, t + chapterSec(c)) });
      t += chapterSec(c);
    }
  }
  const voiceWin: [number, number][] = [];
  const subtitles = plan.subtitles === true;
  for (const [ci, v] of voices) {
    const st0 = fitted.starts.get(ci);
    if (st0 === undefined) continue;
    const st = shift(st0);
    voiceWin.push([st, st + v.sec]);
    if (!subtitles) continue;
    for (const [k, sc] of subScreens(v.text, v.sec).entries()) {
      const f = path.join(dir, `sub${ci}_${k}.png`);
      await writeFile(f, subPng(sc.lines, size));
      overs.push({ png: f, from: st + sc.from, to: st + sc.to });
    }
  }
  // words never sit on top of each other: a chapter name inside a voice window is dropped (the subtitle says more)
  const shown = overs.filter((o, i) => i === 0 || !voiceWin.some(([a, b]) => o.png.includes("/ch") && o.from < b && o.to > a));

  // 5. sound: place sound (made per shot), music under everything, voices
  const origWin: [number, number][] = [];
  pieces.forEach((p, i) => {
    if (p.shot.sound === "original") origWin.push([starts[i], starts[i] + p.sec]);
  });
  const mood = plan.mood ?? "calm";
  const music = path.join(MUSIC_DIR, `${existsSync(path.join(MUSIC_DIR, `${mood}.mp3`)) ? mood : "calm"}.mp3`);
  const inputs: string[] = ["-i", joined, "-stream_loop", "-1", "-i", music];
  const vlist = [...voices.entries()].filter(([ci]) => fitted.starts.has(ci));
  for (const [, v] of vlist) inputs.push("-i", v.file);
  const firstPng = 2 + vlist.length;
  for (const o of shown) inputs.push("-loop", "1", "-framerate", "30000/1001", "-t", Math.max(0.4, o.to - o.from).toFixed(2), "-i", o.png);

  const V = inAny(voiceWin);
  const O = inAny(origWin);
  let fc = `[0:v]null[v0]`;
  shown.forEach((o, i) => {
    const d = Math.max(0.4, o.to - o.from);
    fc += `;[${firstPng + i}:v]format=rgba,fade=t=in:st=0:d=0.3:alpha=1,fade=t=out:st=${(d - 0.3).toFixed(2)}:d=0.3:alpha=1,setpts=PTS-STARTPTS+${o.from.toFixed(3)}/TB[t${i}];[v${i}][t${i}]overlay=0:0:eof_action=pass[v${i + 1}]`;
  });
  let vOut = `v${shown.length}`;
  const F = EDIT_RULES.endFadeSec;
  if (!endMp4) {
    // RULES 3-5: the last shot slowly goes dark (no ending card)
    fc += `;[${vOut}]fade=t=out:st=${Math.max(0, total - F).toFixed(2)}:d=${F}[vend]`;
    vOut = "vend";
  }
  const MUS = 0.5;
  const underTalk = MUS * Math.pow(10, EDIT_RULES.musicUnderTalkDb / 20);
  fc += `;[0:a]volume='if(${V},0.45,1)':eval=frame[place]`;
  fc += `;[1:a]atrim=0:${total.toFixed(2)},asetpts=PTS-STARTPTS,volume='if(${V},0.12,if(${O},${underTalk.toFixed(3)},${MUS}))':eval=frame,afade=t=in:d=1.5,afade=t=out:st=${Math.max(0, total - 3).toFixed(2)}:d=3[mus]`;
  const mixIn = ["[place]", "[mus]"];
  vlist.forEach(([ci], k) => {
    const ms = Math.round(shift(fitted.starts.get(ci)!) * 1000);
    fc += `;[${2 + k}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms}|${ms},volume=1.6[vo${k}]`;
    mixIn.push(`[vo${k}]`);
  });
  fc += `;${mixIn.join("")}amix=inputs=${mixIn.length}:normalize=0:duration=first,afade=t=out:st=${Math.max(0, total - F).toFixed(2)}:d=${F},loudnorm=I=-17.5:TP=-1.5:LRA=11,aresample=48000[aout]`; // RULES 4-3: about −16 LUFS (one-pass loudnorm lands ~1.5 dB above its aim)
  const scriptFile = path.join(dir, "filter.txt");
  await writeFile(scriptFile, fc);
  const out = path.join(dir, `${mode}.mp4`);
  await ff([...inputs, "-/filter_complex", scriptFile, // ffmpeg 7+: read the filter from a file (-filter_complex_script is gone in 9)
    "-map", `[${vOut}]`, "-map", "[aout]", "-t", total.toFixed(2), ...H264, "-b:v", final ? "10M" : "4M", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out]);
  log(`${mode} ${total.toFixed(0)}초`);

  // 6. keep: the video, and for the draft a small picture of every shot (the edit check screen)
  const key = await saveFile(projectId, "video/mp4", await readFile(out));
  const thumbs: { shot: string; key: string }[] = [];
  if (!final) {
    for (const p of pieces) {
      const jpg = `${p.file}.thumb.jpg`;
      await ff(["-ss", Math.min(0.4, p.sec / 2).toFixed(2), "-i", p.file, "-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "5", jpg]);
      thumbs.push({ shot: p.shot.id, key: await saveFile(projectId, "image/jpeg", await readFile(jpg)) });
    }
  }
  return { key, thumbs, seconds: total, plan, notes: fitted.notes };
}
