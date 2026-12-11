import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { existsSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { db } from "../db";
import { claudeModel } from "../ai";
import { logClaude } from "../cost";
import { localPath } from "../storage";
import { asAsk } from "./common";
import { KINDS, REJECTS, type Segment } from "./rules";
import { ff, H264, photoInfo, photoJpeg, probe, timeFromMeta, timeFromName, upright, workDir } from "./media";

/**
 * 4절 AI가 보기 (Mac 일꾼) — ported from T48 01~04:
 *   1. shooting time first (DEC-050): file name → the file's own record → EXIF → upload order
 *   2. a light 720p copy (videotoolbox), a 640×360 picture every 4 seconds, a small mono sound file
 *   3. speech to text with segment times (whisper-1), made-up lines dropped (T48 speech.mjs)
 *   4. one Claude call per video with its pictures and words: summary, place (only with a visible reason), and the
 *      whole video in 3–8 s segments, each with a kind, a reject reason and a 0–10 score (RULES v1, rules.ts).
 *      Photos: one call per 12 photos, one segment each. The program chooses from the scores (rules.ts).
 * Everything is kept on the Clip row (look), the working files under workDir (not kept).
 */
export const FRAME_EVERY = 4;
const tzOf = (ask: unknown) => asAsk(ask)?.tz || process.env.CLIPS_TZ || "America/New_York";

export const proxyFile = async (projectId: string, clipId: string, photo: boolean) => path.join(await workDir(projectId, "proxy"), `${clipId}.${photo ? "jpg" : "mp4"}`);

/** 1 + 2: time, size, proxy, pictures, sound. Idempotent (files already made are kept). */
export async function prepareClip(clipId: string) {
  const c = await db.clip.findUniqueOrThrow({ where: { id: clipId }, include: { project: { select: { clipAsk: true } } } });
  const tz = tzOf(c.project.clipAsk);
  const src = await localPath(c.key);
  const proxy = await proxyFile(c.projectId, c.id, c.kind === "photo");
  const frames = await workDir(c.projectId, `frames/${c.id}`);
  if (c.kind === "photo") {
    const info = await photoInfo(src, tz).catch(() => ({ width: 0, height: 0, shotAt: null }));
    if (!existsSync(proxy)) await photoJpeg(src, proxy, 1920);
    if (!existsSync(path.join(frames, "f_001.jpg"))) await photoJpeg(proxy, path.join(frames, "f_001.jpg"), 640);
    const fromName = timeFromName(c.name, tz);
    const shotAt = info.shotAt ?? fromName;
    await db.clip.update({
      where: { id: c.id },
      data: { width: info.width, height: info.height, shotAt, timeSource: info.shotAt ? "exif" : fromName ? "file_name" : "upload_order" },
    });
    return;
  }
  const p = await probe(src);
  const fromName = timeFromName(c.name, tz);
  const fromMeta = timeFromMeta(p.creationTime);
  const { w, h } = upright(p);
  await db.clip.update({
    where: { id: c.id },
    data: {
      durationSec: p.duration,
      width: w,
      height: h,
      rotation: p.rotation,
      shotAt: fromName ?? fromMeta,
      timeSource: fromName ? "file_name" : fromMeta ? "creation_time" : "upload_order",
    },
  });
  if (!existsSync(proxy)) {
    // fit inside 1280×720, keep the shape (a tall phone video stays tall; render puts it on a blurred background)
    const vf = "scale=w=1280:h=720:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30000/1001,format=yuv420p";
    await ff(["-i", src, "-vf", vf, ...H264, "-b:v", "4M", ...(p.hasAudio ? ["-c:a", "aac", "-b:a", "128k", "-ac", "2"] : ["-an"]), "-movflags", "+faststart", `${proxy}.tmp.mp4`]);
    const { rename } = await import("node:fs/promises");
    await rename(`${proxy}.tmp.mp4`, proxy);
  }
  if (!(await readdir(frames)).length) await ff(["-i", proxy, "-vf", `fps=1/${FRAME_EVERY},scale=640:360:force_original_aspect_ratio=decrease`, "-q:v", "4", path.join(frames, "f_%03d.jpg")]);
  const audio = path.join(await workDir(c.projectId, "audio"), `${c.id}.mp3`);
  if (p.hasAudio && !existsSync(audio)) await ff(["-i", proxy, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", audio]);
}

// --- 3. speech -------------------------------------------------------------------------------------
export type Seg = { start: number; end: number; text: string; speech: boolean };
const FAKE = [/영상은 여기까지/, /시청해 ?주셔서/, /다음 (영상|에)/, /thank you for watching/i, /구독/, /MBC|KBS|SBS 뉴스/];
/** T48 speech.mjs: whisper makes up lines on music, wind and silence. */
export function cleanSpeech(t: { language?: string; segments: Seg[] } | null): Seg[] {
  if (!t || (t.language && !["korean", "english", "ko", "en"].includes(t.language))) return [];
  const count: Record<string, number> = {};
  for (const s of t.segments) count[s.text] = (count[s.text] ?? 0) + 1;
  return t.segments.filter((s) => s.speech && !FAKE.some((r) => r.test(s.text)) && count[s.text] < 3 && s.text.replace(/[^가-힣a-z]/gi, "").length > 3);
}

async function transcribeClip(projectId: string, clipId: string, seconds: number): Promise<{ language?: string; segments: Seg[] } | null> {
  const audio = path.join(await workDir(projectId, "audio"), `${clipId}.mp3`);
  if (!existsSync(audio) || !process.env.OPENAI_API_KEY) return null;
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(await readFile(audio))], { type: "audio/mpeg" }), `${clipId}.mp3`);
  form.append("model", "whisper-1");
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "segment");
  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: form });
  if (!res.ok) throw new Error(`whisper ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as { language?: string; segments?: { start: number; end: number; text: string; no_speech_prob: number; avg_logprob: number }[] };
  await db.job.create({ data: { projectId, type: "clips_transcribe", key: `clips_transcribe:${clipId}:${Date.now()}`, status: "done", model: "whisper-1", audioSeconds: Math.round(seconds) } });
  return {
    language: j.language,
    segments: (j.segments ?? []).map((s) => ({ start: +s.start.toFixed(1), end: +s.end.toFixed(1), text: s.text.trim(), speech: s.no_speech_prob < 0.5 && s.avg_logprob > -1.0 })),
  };
}

// --- 4. Claude looks (RULES v1 2-1 · 2-2 · 2-3) ------------------------------------------------------
const LOOK_SYSTEM = `당신은 가족 여행·행사 영상 편집자의 조수입니다. 한 영상 파일에서 4초마다 뽑은 그림(t=초)과, 그 영상의 말을 글로 옮긴 것(시각 표시)을 받습니다.
할 일: 영상 전체를 처음부터 끝까지 빈틈없이 3~8초 토막(segments)으로 나누고, 토막마다 보이는 것·종류·버릴 이유·점수를 적습니다. 편집은 프로그램이 이 점수로 고르므로 정직하게 매기세요. 대부분의 토막은 평범합니다.
토막 나누기: 그림이 바뀌는 곳에서 나눕니다. 같은 그림이 길게 이어지면 8초마다 나눕니다. start·end는 초.
kind (하나): people 일행이 화면의 주인공 / scenery 풍경·건물·바다 / food 음식·물건 / travel 이동(운전·차창·비행기, 길만 보이며 걷기) / arrival 도착·간판·입구처럼 장소가 바뀜을 알리는 장면
reject (해당하면 하나, 없으면 ""): shake 크게 흔들리거나 휙 돌아감(걸으며 찍은 작은 흔들림은 괜찮음) / blur 흐림·너무 어둠·하늘이 하얗게 날아감·해를 정면으로 찍어 뿌옇게 / mistake 바닥·주머니·손가락·렌즈를 가림 / sky 카메라가 하늘만 / glare 차 안에서 앞유리 반사·와이퍼·대시보드가 화면을 많이 가림 / stranger 모르는 사람 얼굴이나 차 번호판이 크게
점수:
- people 0~4: 일행이 나옴 1, 얼굴·표정이 보임 +1, 웃음·몸짓·서로 이야기 +1, 그 장소를 즐기는 모습 +1. 일행이 없으면 0(지나가는 모르는 사람도 0).
- place 0~3: 그 여행지임을 알 수 있는 풍경·건물·간판·바다·음식. 어디서나 볼 수 있는 길·주차장·하늘은 0~1.
- quality 0~2: 수평·안정·밝기·주제가 가운데.
- novelty 0~1: 이 파일의 앞 토막과 다른 그림이면 1, 비슷한 그림이 이어지면 0.
그 밖에:
- 보이는 것만 적습니다. 이름·관계·사람 수를 짐작하지 말고 "모자 쓴 여자분"처럼 보이는 대로.
- 장소는 간판·글자처럼 그림에 근거가 있을 때만, 없으면 "모름".
- 말 옮긴 글은 기계가 만든 것이라 틀릴 수 있습니다(라디오·음악·바람). 그림과 맞지 않으면 믿지 마세요.
- bigFace: 사람 얼굴이 화면을 크게 채우는 구간(누구인지는 적지 않음).
- 모든 글은 짧은 한국어로.`;
const SegSchema = z.object({
  start: z.number(),
  end: z.number(),
  what: z.string(),
  kind: z.enum(KINDS),
  reject: z.enum(["", ...REJECTS]),
  people: z.number().int(),
  place: z.number().int(),
  quality: z.number().int(),
  novelty: z.number().int(),
});
const LookSchema = z.object({
  summary: z.string(),
  place: z.string(),
  segments: z.array(SegSchema),
  bigFace: z.array(z.object({ start: z.number(), end: z.number() })),
});
/** segments: RULES v1 (2026-12-10). Looks made before that have frames / moments / skip instead (kept readable). */
export type Look = { summary: string; place: string; segments?: Segment[]; bigFace: { start: number; end: number }[]; speech?: Seg[]; photo?: boolean } & {
  frames?: { t: number; what: string; quality: number; interest: number }[];
  moments?: { start: number; end: number; label: string; score: number }[];
  skip?: { start: number; end: number; why: string }[];
};

const PhotoSchema = z.object({
  photos: z.array(SegSchema.omit({ start: true, end: true }).extend({ i: z.number().int(), place_name: z.string(), bigFace: z.boolean() })),
});

const img = async (file: string) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: (await readFile(file)).toString("base64") } });

export async function lookVideo(clipId: string) {
  const c = await db.clip.findUniqueOrThrow({ where: { id: clipId } });
  const dir = await workDir(c.projectId, `frames/${c.id}`);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".jpg")).sort();
  const transcript = await transcribeClip(c.projectId, c.id, c.durationSec ?? 0).catch(() => null);
  const speech = cleanSpeech(transcript);
  const when = c.shotAt ? c.shotAt.toISOString().slice(0, 16).replace("T", " ") : "모름";
  const content: Anthropic.Beta.BetaContentBlockParam[] = [{ type: "text", text: `영상 · 찍은 시각 ${when} (UTC) · 길이 ${Math.round(c.durationSec ?? 0)}초` }];
  // at most 90 pictures in one call (a 6-minute video); longer ones take every second picture
  const step = files.length > 90 ? Math.ceil(files.length / 90) : 1;
  for (let i = 0; i < files.length; i += step) {
    content.push({ type: "text", text: `t=${i * FRAME_EVERY}s` });
    content.push(await img(path.join(dir, files[i])));
  }
  content.push({ type: "text", text: "말 옮긴 글:\n" + (speech.length ? speech.map((s) => `[${s.start}-${s.end}s] ${s.text}`).join("\n") : "(알아들을 말 없음)") });
  const res = await new Anthropic().beta.messages
    .stream({
      model: process.env.CLIPS_LOOK_MODEL || claudeModel(),
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(LookSchema) },
      system: LOOK_SYSTEM,
      messages: [{ role: "user", content }],
    })
    .finalMessage();
  await logClaude(c.projectId, "clips_look", res);
  if (res.stop_reason === "refusal" || !res.parsed_output) throw new Error(`look ${res.stop_reason}`);
  const look: Look = { ...res.parsed_output, speech };
  await db.clip.update({ where: { id: c.id }, data: { look: look as object, place: look.place && look.place !== "모름" ? look.place.slice(0, 100) : null, status: "ready", error: null } });
}

export async function lookPhotos(projectId: string, clipIds: string[]) {
  const clips = await db.clip.findMany({ where: { id: { in: clipIds } }, orderBy: { order: "asc" } });
  const content: Anthropic.Beta.BetaContentBlockParam[] = [{ type: "text", text: `사진 ${clips.length}장. 사진마다 i 번호로 답하세요.` }];
  for (const [i, c] of clips.entries()) {
    content.push({ type: "text", text: `i=${i}` });
    content.push(await img(path.join(await workDir(projectId, `frames/${c.id}`), "f_001.jpg")));
  }
  const res = await new Anthropic().beta.messages
    .stream({
      model: process.env.CLIPS_LOOK_MODEL || claudeModel(),
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(PhotoSchema) },
      system:
        LOOK_SYSTEM.replace("한 영상 파일에서 4초마다 뽑은 그림(t=초)과, 그 영상의 말을 글로 옮긴 것(시각 표시)을", "사진 여러 장을").replace(/할 일:[^\n]*\n토막 나누기:[^\n]*\n/, "할 일: 사진마다(i 번호) 보이는 것·종류·버릴 이유·점수와 장소(place_name)를 적습니다. 정직하게 매기세요.\n") +
        "\n사진은 novelty를 앞 사진과 비교해 매깁니다.",
      messages: [{ role: "user", content }],
    })
    .finalMessage();
  await logClaude(projectId, "clips_look_photos", res);
  if (!res.parsed_output) throw new Error(`photos ${res.stop_reason}`);
  for (const p of res.parsed_output.photos) {
    const c = clips[p.i];
    if (!c) continue;
    const { i: _i, place_name, bigFace, ...seg } = p;
    void _i;
    const look: Look = {
      summary: p.what,
      place: place_name,
      segments: [{ ...seg, start: 0, end: 5 }],
      bigFace: bigFace ? [{ start: 0, end: 5 }] : [],
      photo: true,
    };
    await db.clip.update({ where: { id: c.id }, data: { look: look as object, place: place_name && place_name !== "모름" ? place_name.slice(0, 100) : null, status: "ready", error: null } });
  }
}

/** All the story's files: prepare (pictures, time) and look. Videos 3 at a time. Returns how many failed. */
export async function lookAll(projectId: string, log: (m: string) => void = () => {}) {
  const todo = await db.clip.findMany({ where: { projectId, status: "uploaded" }, orderBy: { order: "asc" } });
  let failed = 0;
  let next = 0;
  const videos = todo.filter((c) => c.kind === "video");
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (next < videos.length) {
        const c = videos[next++];
        try {
          await prepareClip(c.id);
          await lookVideo(c.id);
          log(`보기 ${c.name}`);
        } catch (e) {
          failed++;
          await db.clip.update({ where: { id: c.id }, data: { status: "failed", error: e instanceof Error ? e.message.slice(0, 300) : "error" } });
          log(`보기 실패 ${c.name}: ${e instanceof Error ? e.message : e}`);
        }
      }
    }),
  );
  const photos = todo.filter((c) => c.kind === "photo");
  const ok: string[] = [];
  for (const c of photos) {
    try {
      await prepareClip(c.id);
      ok.push(c.id);
    } catch (e) {
      failed++;
      await db.clip.update({ where: { id: c.id }, data: { status: "failed", error: e instanceof Error ? e.message.slice(0, 300) : "error" } });
    }
  }
  for (let i = 0; i < ok.length; i += 12) {
    try {
      await lookPhotos(projectId, ok.slice(i, i + 12));
    } catch (e) {
      failed += ok.slice(i, i + 12).length;
      log(`사진 보기 실패: ${e instanceof Error ? e.message : e}`);
    }
  }
  return failed;
}

/** After the video is finished: the working files go (the originals stay until CLIP_KEEP_DAYS). */
export async function dropWorkFiles(projectId: string) {
  await rm(await workDir(projectId), { recursive: true, force: true });
}
