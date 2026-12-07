import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { Resvg } from "@resvg/resvg-js";
import { db } from "./db";
import { logEvent } from "./flow";
import { NO_TEXT } from "./look";

/**
 * DEC-038 ② 말하는 영상 (Tim 2026-12-04, format T22 v02):
 *   - every scene is a photo-like background with no people (Krea2, the words below);
 *   - the customer's photo becomes one "person card": upper body on white, in color (Qwen Image Edit);
 *   - the customer reads each scene (reading) and approves it; after the pictures are approved, each
 *     reading is cut at pauses into pieces of 10 s or less and the card is lip-synced to them on the
 *     RTX 5090 (IA2V workflow, 544×544, a restrained prompt — T21: about 35% less mouth movement);
 *   - the video: background (slow zoom) + the speaking card in a white rounded square at the bottom
 *     right (480 px at 1392,552) + big subtitles in the space on the left + the customer's own recording
 *     (the original audio, never the lip-sync model's).
 */

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";

/** Claude writes one English background sentence per scene (code adds the photo style and "no text"). */
export const TALK_PREP_SYSTEM = `당신은 SayAndKeep의 배경 그림 준비 담당입니다. 고객이 직접 말하는 영상의 장면마다, 그림 AI에게 줄 영어 배경 문장을 씁니다. 말하는 사람은 코드가 화면 오른쪽 아래에 따로 넣으므로 배경에는 사람을 넣지 않습니다. 글자 화면(title_card) 장면은 aiPrompt를 null로 둡니다.

aiPrompt — 영어 한 단락
- 사진처럼 보이는 실제 장소: 구도(예: "Wide landscape view:", "Medium view of a kitchen table:"), 장소, 시대, 계절, 시간, 빛, 물건(3개 이하), 분위기를 구체적으로. 고객 이야기에 없는 사건이나 물건을 보태지 않습니다.
- 사람·얼굴·손·실루엣을 넣지 않습니다. people, person, figure, man, woman 같은 말을 쓰지 않고 "deserted, empty, quiet"를 씁니다. "No people"이라고 쓰지 않습니다(오히려 사람이 생김).
- 화면 오른쪽 아래(말하는 사람 자리)와 왼쪽 가운데(큰 자막 자리)는 무늬가 적고 차분하게: 하늘, 벽, 물, 들판, 식탁 면처럼.
- 글자·간판 글씨를 그리지 않습니다.

people — 언제나 0.
motion — 언제나 null.`;

/** The image model's whole prompt for one background. */
export const talkPrompt = (scene: string) =>
  `${scene.trim()}\nA realistic photograph, natural light, gentle colors, shallow depth of field, 35mm lens, high detail. Deserted and quiet. ${NO_TEXT}`;

/** Qwen Image Edit on the customer's photo → the person card. */
export const CARD_PROMPT =
  "Turn this photo into a clean portrait photograph of the same person: upper body from the chest up, facing the camera, centered, on a plain pure white background. Keep the same face, age, hair, glasses and clothes exactly, so the family recognizes them. Natural realistic colors (if the photo is black and white, colorize it naturally). Soft even light. No text.";

/** T21: the restrained mouth. */
/**
 * Tim 2026-12-04: with the photo as first AND last frame, "restrained mouth, gentle head movement" made the
 * model nod with a closed mouth for seconds. Now: natural (not exaggerated) lips on every syllable, head still.
 */
export const LIPSYNC_PROMPT =
  "One continuous shot from a fixed camera: the same framing as the first frame from start to end, head and shoulders the same size in the picture, no zoom, no close-up, no cut. A person speaking calmly and warmly to the camera, like a quiet everyday conversation. The lips move softly with every syllable of the voice, from the first word to the last word: small, relaxed mouth openings, the jaw moves only a little, never wide open. The head stays still and level, no nodding; steady eyes; the same pose, clothes and plain white background. When the voice is silent the mouth is closed and still.";

/**
 * Tim 2026-12-04 ("입이 아직도 약간 과장되게 … 조금만 작게"): the words barely change the mouth (T26: the model
 * follows the voice). The 8-step speed LoRA at 0.5 instead of 1 → about 30% less mouth movement, the same
 * face, framing even steadier, the same time. (0.75: about 15% less; a quieter or muffled voice: no change.)
 * APPROVED by Tim 2026-12-04 22:30 ("지금 입의 움직임 아주 좋습니다") — DEC-041. This and LIPSYNC_PROMPT are the
 * standard: do not change them without a new SPEC version and the talk-check test (MOUTH_REF below).
 */
export const LIPSYNC_LORA = 0.5;
/**
 * The approved mouth (DEC-041), measured by `npm run talk-check` on the reference video C35 v03:
 * mouth-move (frame-to-frame change in the mouth window, voice bins) 8.6–9.6, mean 9.2;
 * mouth-open (difference from the closed mouth) 23.4–25.8, mean 24.7. Outside min..max = the mouth changed.
 */
export const MOUTH_REF_H3 = { move: 9.2, open: 24.7, moveMin: 7, moveMax: 12, decision: "DEC-041" } as const;

/**
 * Tim 2026-12-07 (DEC-046, tests T35·T36): the person is lip-synced with LongCat-Video-Avatar 1.6 (RTX 5090,
 * ComfyUI 0.44), not MiniMax H3. Blind compare: "LongCat 640 > H3 > LongCat 480" ("C 가 가장 자연스럽습니다"),
 * mouth size = LongCat's own (Tim: "Current setting", mix_alpha 1.0 — not the smaller 0.5).
 * H3 stays in the code: TALK_MODEL=h3 in the worker's environment switches back. A take keeps the model it was
 * sent with (talk.model), also when it is made again.
 */
export type TalkModel = "longcat" | "h3";
export const TALK_MODEL: TalkModel = process.env.TALK_MODEL === "h3" ? "h3" : "longcat";
/** LongCat makes the take at 640×640 from the 480 px card (Tim's pick); the edit shows it at 480 */
export const LONGCAT_PX = 640;
/**
 * LongCat starts on the card but cannot be told the last frame: the take's last TAKE_END_FADE_SEC are dissolved
 * into the card (T36), so it ends exactly on the photo like an H3 take. Every take already ends in a pause
 * (TALK_GAP_SEC + TALK_JOIN_SEC), where LongCat closes the mouth and keeps still.
 */
export const TAKE_END_FADE_SEC = 0.4;
/** LongCat's mouth as Tim chose it (T35 640×640 take, the same measurement as talk-check) */
export const MOUTH_REF_LONGCAT = { move: 11.8, open: 28.6, moveMin: 7, moveMax: 14, decision: "DEC-046" } as const;
export const mouthRef = (model?: TalkModel | null) => ((model ?? "h3") === "longcat" ? MOUTH_REF_LONGCAT : MOUTH_REF_H3);
/** the reference for new takes */
export const MOUTH_REF = mouthRef(TALK_MODEL);

/**
 * Dissolve the end of a LongCat take into the card (same length, sound kept): `card` is the 480 px input card,
 * scaled to the take's size. Writes `out` (a new file).
 */
export async function endOnCard(take: string, card: string, out: string, fade = TAKE_END_FADE_SEC) {
  const { stdout } = await run(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate,duration", "-of", "json", take]);
  const s = (JSON.parse(stdout).streams?.[0] ?? {}) as { width?: number; height?: number; r_frame_rate?: string; duration?: string };
  const w = s.width ?? LONGCAT_PX, h = s.height ?? LONGCAT_PX, fps = s.r_frame_rate ?? "25/1";
  const dur = Number(s.duration) || (await mediaSeconds(take));
  const at = Math.max(0, dur - fade).toFixed(3);
  await run(FFMPEG, [
    "-n", "-v", "error", "-i", take, "-loop", "1", "-framerate", fps, "-t", String(fade), "-i", card,
    "-filter_complex",
    `[1:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,format=yuv420p,fps=${fps},settb=AVTB[c];` +
      `[0:v]setsar=1,format=yuv420p,fps=${fps},settb=AVTB[v];[v][c]xfade=transition=fade:duration=${fade}:offset=${at}[o]`,
    "-map", "[o]", "-map", "0:a?", "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", out,
  ]);
  return out;
}
export const LIPSYNC_FPS = 24;
/** the person is made at the size it is shown (the 480 px card), which is also faster */
export const CARD_PX = 480;
/** frames for the IA2V workflow: 8n+3, covering `sec` */
export const lipsyncFrames = (sec: number) => 8 * Math.ceil((Math.ceil(sec * LIPSYNC_FPS) - 3) / 8) + 3;

/**
 * Tim 2026-12-04 (T24): "사람은 하나의 컷으로 배경은 여러 컷으로". The person is not made scene by scene: the
 * readings are laid on one timeline (the video's), and the person is lip-synced in takes of about
 * TALK_TAKE_SEC. Every take starts AND ends on the card photo, facing the camera (first + last frame), and
 * ends in a longer pause after a scene, so the takes join without a jump ("연결 전후에서는 최대한 정면을 보는 자세").
 */
export const TALK_TAKE_SEC = 30;
export const TALK_TAKE_MAX_SEC = 50;
/** the pause after every reading */
export const TALK_GAP_SEC = 0.8;
/** and the extra pause where a take ends: time to settle on the photo with the mouth closed */
export const TALK_JOIN_SEC = 1;
/** silence before each take: room to leave the still photo before the first word (cut off in the edit) */
export const LIPSYNC_LEAD_SEC = 0.5;

export async function mediaSeconds(file: string) {
  const { stdout } = await run(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return Number(stdout.trim()) || 0;
}

/**
 * T25 (C34, C35 take 1): now and then the lip-sync model cuts to a close-up of the face in the middle of a
 * take and jumps back to the photo at the end (last frame) — the jump Tim does not want. A take must keep
 * the photo's framing: every frame is compared with the LAST one (always the card: H3's last frame, or
 * LongCat's end dissolved into the card — endOnCard; the first frames can be a blend — C34) on a small grey picture of
 * the top half (hair, eyes, glasses — the mouth moves, so it is left out). Returns the share of the take
 * that is off and the worst second.
 */
export async function takeFraming(file: string) {
  const S = 48, FPS = 4;
  const { stdout } = await run(FFMPEG, ["-v", "error", "-i", file, "-vf", `fps=${FPS},scale=${S}:${S},format=gray`, "-f", "rawvideo", "-"], { encoding: "buffer", maxBuffer: 1 << 26 });
  const n = Math.floor(stdout.length / (S * S));
  const half = (S * S) / 2;
  const ref = (n - 1) * S * S;
  const diff: number[] = [];
  for (let f = 0; f < n; f++) {
    let d = 0;
    for (let k = 0; k < half; k++) d += Math.abs(stdout[f * S * S + k] - stdout[ref + k]);
    diff.push(d / half);
  }
  const off = diff.filter((d) => d > TAKE_OFF_DIFF).length / Math.max(1, n);
  return { off, worst: Math.max(...diff), frames: n };
}
/** a frame this far from the card (mean grey difference, 0..255, top half) is out of the card's framing */
export const TAKE_OFF_DIFF = 18;
/** more than this share of the take out of framing → make the take again with another seed */
export const TAKE_OFF_MAX = 0.05;

export type TimelineScene = { sceneId: string; i: number; title: boolean; start: number; dur: number; audioSec: number; readingId: string | null; readingPath: string | null; takeEnds: boolean };
export type Take = { part: number; start: number; dur: number; sceneId: string; readings: { readingId: string; at: number }[] };

/**
 * ② the video's timeline, used both to queue the takes and to edit (they must agree to the frame):
 * a scene with a reading lasts reading + TALK_GAP_SEC (+ TALK_JOIN_SEC where a take ends); a title card
 * lasts its planned seconds. The person is on screen from the first reading's scene to the last one's.
 */
export async function talkTimeline(projectId: string) {
  const { collectProgress } = await import("./collect");
  const { localPath } = await import("./storage");
  const p = await collectProgress(projectId);
  if (!p) return null;
  const base: Omit<TimelineScene, "start" | "dur" | "takeEnds">[] = [];
  for (const [i, r] of p.rows.entries()) {
    const title = r.scene.choice === "title_card";
    const file = r.narrationAsset ? await localPath(r.narrationAsset.filePath) : null;
    base.push({ sceneId: r.scene.id, i, title, audioSec: file ? await mediaSeconds(file) : 0, readingId: r.narrationAsset?.id ?? null, readingPath: file });
  }
  const talk = base.filter((b) => !b.title && b.readingId).map((b) => b.i);
  const ends = new Set<number>();
  // where takes end: after the scene that brings the take to TALK_TAKE_SEC, or before it would pass the max
  let len = 0;
  for (const [k, i] of talk.entries()) {
    const sec = base[i].audioSec + TALK_GAP_SEC + TALK_JOIN_SEC;
    const next = talk[k + 1];
    len += sec;
    const nextSec = next === undefined ? 0 : base[next].audioSec + TALK_GAP_SEC;
    if (next === undefined || len >= TALK_TAKE_SEC || len + nextSec > TALK_TAKE_MAX_SEC) {
      ends.add(i);
      len = 0;
    } else len -= TALK_JOIN_SEC;
  }
  const scenes: TimelineScene[] = [];
  let at = 0;
  for (const b of base) {
    const talking = !b.title && !!b.readingId;
    const dur = talking ? Math.max(b.audioSec + TALK_GAP_SEC + (ends.has(b.i) ? TALK_JOIN_SEC : 0), 2.5) : Math.max(p.rows[b.i].scene.durationSec, b.audioSec + TALK_GAP_SEC, 2.5);
    scenes.push({ ...b, start: at, dur, takeEnds: ends.has(b.i) });
    at += dur;
  }
  const takes: Take[] = [];
  let cur: Take | null = null;
  const first = talk[0], last = talk[talk.length - 1];
  for (const s of scenes) {
    if (first === undefined || s.i < first || s.i > last) continue;
    if (!cur) cur = { part: takes.length + 1, start: s.start, dur: 0, sceneId: s.sceneId, readings: [] };
    if (s.readingId && !s.title) cur.readings.push({ readingId: s.readingId, at: Math.round((s.start - cur.start) * 1000) / 1000 });
    cur.dur = s.start + s.dur - cur.start;
    if (s.takeEnds) {
      takes.push(cur);
      cur = null;
    }
  }
  const span = takes.length ? { start: takes[0].start, end: takes[takes.length - 1].start + takes[takes.length - 1].dur } : null;
  return { scenes, takes, span, total: at };
}

/** Queue the person card (once). The job belongs to the first scene (AiJob needs a scene). */
export async function queueCard(projectId: string) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (!p.lookPhotoId || p.aiProvider !== "comfyui") return null;
  const sc = await db.scenario.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { scenes: { orderBy: { order: "asc" }, take: 1 } } });
  const first = sc?.scenes[0];
  if (!first) return null;
  const { ACTIVE } = await import("./aiGen");
  if (await db.aiJob.count({ where: { projectId, kind: "card", step: { in: ACTIVE } } })) return null;
  return db.aiJob.create({
    data: { projectId, sceneId: first.id, provider: "comfyui", kind: "card", step: "wake", prompt: CARD_PROMPT, refShowingId: p.lookPhotoId, seed: Math.floor(Math.random() * 2 ** 31) },
  });
}

/** After the pictures are approved: one lip-sync job per take of the person (see talkTimeline). */
export async function queueLipsync(projectId: string) {
  // Tim 2026-12-06: with 성우 the voices are Tim's Typecast files — wait until every scene has its voice
  const { collectProgress } = await import("./collect");
  const prog = await collectProgress(projectId);
  if (prog?.rows.some((r) => r.narrationBy && !r.narrationAsset)) return 0; // asked again by maybeReady as voices come in
  const tl = await talkTimeline(projectId);
  if (!tl?.takes.length) return 0;
  const { ACTIVE } = await import("./aiGen");
  if (await db.aiJob.count({ where: { projectId, kind: "lipsync", step: { in: ACTIVE } } })) return 0;
  for (const t of tl.takes) {
    await db.aiJob.create({
      data: {
        projectId, sceneId: t.sceneId, provider: "comfyui", kind: "lipsync", step: "wake", prompt: LIPSYNC_PROMPT,
        edit: { talk: { take: true, part: t.part, start: t.start, dur: t.dur, lead: LIPSYNC_LEAD_SEC, readings: t.readings } }, seed: Math.floor(Math.random() * 2 ** 31),
      },
    });
  }
  await logEvent(projectId, "lipsync_queued", { takes: tl.takes.length, seconds: Math.round(tl.span ? tl.span.end - tl.span.start : 0) });
  return tl.takes.length;
}

/** model: set when the take is sent to the PC (missing on takes made before DEC-046 = H3) */
export type TalkInfo = { part: number; start: number; dur: number; lead?: number; tail?: number; readingId?: string; take?: boolean; readings?: { readingId: string; at: number }[]; try?: number; model?: TalkModel };
/** a take out of the photo's framing is made again this many times at most (then kept, and Tim is told) */
export const TAKE_REDO_MAX = 2;
export const talkOf = (job: { kind: string; edit: unknown }) => (job.kind === "lipsync" ? ((job.edit as { talk?: TalkInfo } | null)?.talk ?? null) : null);

// --- subtitles (T22 v02: Pretendard Bold 88 px, white with a dark edge, centered in the left space) ---

const SUB_FONT = process.env.TALK_FONT || "/Volumes/work/30_Workflows/Fonts/Pretendard/Pretendard-Bold.otf";
const SUB_FAMILY = process.env.TALK_FONT_FAMILY || "Pretendard";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function wrapKo(text: string, n: number) {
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

/**
 * The scene's words as subtitle screens (at most 2 lines of about 13 characters), each shown for a
 * share of the reading proportional to its length. Automatic; word times from speech-to-text later.
 */
export function subtitleScreens(text: string, audioSec: number, lead = 0.25) {
  // Screens end where the reader pauses (a sentence end or a comma) whenever the phrase fits;
  // a phrase longer than one screen is wrapped on its own.
  const phrases = text.split(/(?<=[.,!?…。])\s+/).map((x) => x.trim()).filter(Boolean);
  const screens: string[][] = [];
  let cur: string[] = [];
  for (const ph of phrases) {
    let lines = wrapKo(ph, 13);
    if (lines.length > 2) {
      // a very short screen before a long phrase (e.g. "새벽,") goes with it instead of flashing alone
      if (cur.length && cur.join("").length < 8) lines = wrapKo(`${cur.join(" ")} ${ph}`, 13);
      else if (cur.length) screens.push(cur);
      cur = [];
      for (let i = 0; i < lines.length; i += 2) screens.push(lines.slice(i, i + 2));
      continue;
    }
    const joined = wrapKo([...cur, ...lines].join(" "), 13);
    if (cur.length && joined.length > 2) {
      screens.push(cur);
      cur = lines;
    } else cur = joined;
  }
  if (cur.length) screens.push(cur);
  const chars = screens.map((s) => s.join("").replace(/\s/g, "").length || 1);
  const sum = chars.reduce((a, b) => a + b, 0);
  const span = Math.max(0.5, audioSec - lead);
  let t = lead;
  return screens.map((s, i) => {
    const d = (span * chars[i]) / sum;
    const out = { lines: s, from: Math.round(t * 100) / 100, to: Math.round((t + d) * 100) / 100 };
    t += d;
    return out;
  });
}

export function subtitlePng(lines: string[], W = 1920, H = 1080) {
  const size = 88;
  const lh = size * 1.3;
  const cx = 690;
  const cy = 600;
  const top = cy - ((lines.length - 1) * lh) / 2 + size / 3;
  const font = existsSync(SUB_FONT) ? SUB_FONT : process.env.CAPTION_FONT || "/System/Library/Fonts/AppleSDGothicNeo.ttc";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${lines
    .map(
      (l, i) =>
        `<text x="${cx}" y="${top + i * lh}" font-size="${size}" font-weight="700" fill="#ffffff" stroke="#1c1917" stroke-opacity="0.6" stroke-width="7" paint-order="stroke" stroke-linejoin="round" text-anchor="middle" font-family="${SUB_FAMILY}">${esc(l)}</text>`,
    )
    .join("")}</svg>`;
  return new Resvg(svg, { font: { fontFiles: [font], loadSystemFonts: false, defaultFontFamily: SUB_FAMILY } }).render().asPng();
}

/** The white rounded square's mask (480×480, white = shown) and its soft shadow (full frame). */
export const CARD_BOX = { x: 1392, y: 552, size: 480, r: 28 };
export function cardMaskPng() {
  const { size, r } = CARD_BOX;
  return new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="#000"/><rect width="${size}" height="${size}" rx="${r}" fill="#fff"/></svg>`).render().asPng();
}
export function cardShadowPng(W = 1920, H = 1080) {
  const { x, y, size, r } = CARD_BOX;
  return new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter></defs><rect x="${x + 4}" y="${y + 8}" width="${size}" height="${size}" rx="${r}" fill="#000" fill-opacity="0.38" filter="url(#b)"/></svg>`,
  )
    .render()
    .asPng();
}
