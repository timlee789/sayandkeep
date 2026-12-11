import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import sharp from "sharp";
import Anthropic from "@anthropic-ai/sdk";
import { db } from "./db";
import { claudeModel, hasClaudeCredentials } from "./ai";
import { loadFile, localPath, saveFile } from "./storage";
import { fetchStock, findStock, stockOn, usedStock } from "./stock";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CARD_PX, LIPSYNC_LORA, LIPSYNC_PROMPT, LONGCAT_PX, TALK_MODEL, TAKE_OFF_MAX, TAKE_REDO_MAX, endOnCard, lipsyncFrames, takeFraming, talkOf } from "./talking";
import { onVercel } from "./where";
import { logClaude } from "./cost";
import { RELAY_FIX } from "./workerBeat";
import { smartPaste, type Mark } from "./sceneFix";
import { addAsset, maybeReady } from "./collect";
import { AI_GUARD, withGuard } from "./scenePlan";
import { EDIT_NEG, faceFixPrompt, lookOf } from "./look";
import {
  archiveRun,
  copyToComfyInputScript,
  WORK,
  readJob,
  readResult,
  readWorkFile,
  relayAlive,
  requestName,
  sendJob,
  sendRequest,
} from "./relay";

/**
 * DEC-009: AI pictures and clips are made on the RTX 5090 ComfyUI by default.
 *
 *   image: wake → ready → t2i (Krea 2) → import
 *   broll: the same, kept on its Broll row (screen C, C4b: AI pictures where the customer's photos are too few)
 *   video: wake → ready → t2i → copy → i2v (LTX 2.5) → import
 *          (copy_up → upscale with SeedVR2 only when VIDEO_UPSCALE=on — it froze the PC in the first test)
 *   edit:  wake → ready → copy → edit (Qwen Image Edit 2511, fast LoRA, original size) → import (smart paste)
 *          — feature A, 설계 v2 2절 / DEC-031
 *   v4 (DEC-036·037): image/video as above, drawn from the style sentence + character card; when the
 *          customer gave a photo and the scene's face is "close", t2i → copy_face → face (Qwen Edit with
 *          2 pictures, fast mode: only face and hair change toward the photo, T17c·T17d) → import / copy → i2v
 *   ("ready" waits for ComfyUI on port 8188 after the PC boots, and starts it if needed — KB-013 3절)
 *
 * Each step writes one request and waits for its result file; a runner
 * advances all jobs of a project every few seconds. If the server restarts,
 * "진행 확인" on the admin board picks the jobs up again where they were.
 * Atlas Cloud is the option (paid): the prompt is shown for Tim to use there.
 */

const WF = {
  t2i: "30_Workflows/ComfyUI/Workflow-API/T2I-image_krea2_turbo_t2i -API.json",
  i2v: "30_Workflows/ComfyUI/Workflow-API/I2V-video_ltx2_5_i2v - API.json",
  upscale: "30_Workflows/ComfyUI/Workflow-API/V2V-video_seedvr2_7b_upscale - API.json",
  // T10: the stock edit workflow without the FluxKontextImageScale node, so the result keeps the original size
  edit: "30_Workflows/ComfyUI/Workflow-API/I2I-image_qwen_image_edit_2511_int8_noscale - API.json",
  // T10/T17d: the same with a second picture (image 2 = the customer's photo)
  // T53: the scene is made 1 MP for the edit and put back to its own size after (node 202); at the scene's
  // full 2 MP the 4-step edit covered the whole picture in sandy grain
  edit2: "30_Workflows/ComfyUI/Workflow-API/I2I-image_qwen_image_edit_2511_int8_1mp_2ref - API.json",
  // DEC-038 ② (T20~T22): one picture + one voice → a talking clip (544×544, 24 fps, 8n+3 frames)
  // Tim 2026-12-04: the card photo is both the first and the last frame, so every piece starts and ends
  // on the same face and the pieces join without a jump (node 7 last_frame = node 6)
  lipsync: "30_Workflows/ComfyUI/Workflow-API/IA2V-video_minimax_h3_lipsync_firstlast - API.json",
  // DEC-046 (Tim 2026-12-07, T35·T36): LongCat-Video-Avatar 1.6 distilled, 640×640, 25 fps, the whole voice in
  // 3.2 s segments; starts on the card (node 5), the end is dissolved into the card on the Mac (importTalk)
  longcat: "30_Workflows/ComfyUI/Workflow-API/IA2V-video_longcat_avatar16_distilled - API.json",
};
const runFile = promisify(execFile);
const FFMPEG_BIN = process.env.FFMPEG_PATH || "ffmpeg";
/** ② lip-sync: the card and the piece of the reading, as named in ComfyUI's input folder. */
const talkInputs = (job: { id: string; kind: string; edit: unknown }, tag: string) => {
  const t = talkOf(job)!;
  const base = `sayandkeep_${tag}_talk${String(t.part).padStart(2, "0")}_${job.id.slice(-6)}`;
  return { img: `${base}.png`, aud: `${base}.wav` };
};
/** v4 face fix: the photo (a Showing id) is kept on the image/video job in `edit` (kind "edit" jobs use it for feature A). */
const faceFixOf = (job: { kind: string; edit: unknown }) => (job.kind === "edit" ? null : ((job.edit as { faceFix?: string } | null)?.faceFix ?? null));
const faceInputs = (job: { id: string }, tag: string) => ({ scene: `sayandkeep_${tag}_face_in_${job.id.slice(-6)}.png`, photo: `sayandkeep_${tag}_face_ref_${job.id.slice(-6)}.png` });
type EditInfo = { sourceAssetId: string; inputPath: string; mark: Mark; scope: "normal" | "wide" };
const editInfo = (job: { edit: unknown }) => job.edit as EditInfo;
const editInput = (job: { id: string }, tag: string) => `sayandkeep_${tag}_edit_${job.id.slice(-6)}.png`;
const STEP_TIMEOUT_MIN = { stock: 15, wake: 6, ready: 8, t2i: 20, copy: 5, i2v: 40, copy_up: 5, upscale: 50, edit: 10, copy_face: 5, face: 10, lipsync: 35 } as Record<string, number>;
export const ACTIVE = ["stock", "wake", "ready", "start", "t2i", "copy", "i2v", "copy_up", "upscale", "edit", "copy_face", "face", "lipsync", "import"];
const READY_RETRY_SEC = 20;

/**
 * Tim 2026-12-07 ("PC에 일을 보낼 때 고객을 번갈아 보냅니다"): the one PC's ComfyUI works through its line in the
 * order requests come, and the worker runs every customer's jobs side by side — one customer's 50 pictures (or
 * many fixes) went in front of everyone else. Now a customer has at most PC_PER_CUSTOMER requests in that line,
 * and while another customer is waiting to send, a customer that already has one there waits its turn: the line
 * goes customer by customer. A circle fix (the customer is watching, "30초 안") does not wait for others, only for
 * its own limit. Lip-sync takes go one at a time already (below). A step's clock starts when it is really sent.
 */
const GPU_STEPS = ["t2i", "face", "edit", "i2v", "upscale"];
const PC_PER_CUSTOMER = 2;
async function pcTurn(job: { projectId: string; kind: string }) {
  const sent = await db.aiJob.findMany({ where: { step: { in: GPU_STEPS }, request: { not: null } }, select: { projectId: true } });
  const mine = sent.filter((s) => s.projectId === job.projectId).length;
  if (mine >= PC_PER_CUSTOMER) return false;
  if (mine === 0 || job.kind === "edit") return true;
  const other = await db.aiJob.findFirst({ where: { step: { in: GPU_STEPS }, request: null, projectId: { not: job.projectId } }, select: { id: true } });
  return !other;
}
const START_COMFY_AFTER_MIN = 2;

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Image models draw non-English words as text on signs (first real test: "부드러운 그림체"
 * appeared on airport signs). The style always goes in English.
 */
const DEFAULT_STYLE_EN = "soft painterly illustration, warm and calm colors, gentle light";
export const styleInEnglish = (style: string) => (/[\u3131-\uD79D]/.test(style) || !style.trim() ? DEFAULT_STYLE_EN : style);

/** KB-013 5절 B: start ComfyUI if it is not running yet (does nothing when it is). */
const START_COMFY_SCRIPT = [
  "# SayAndKeep: start ComfyUI if it is not listening on 8188",
  "if (Get-NetTCPConnection -LocalPort 8188 -State Listen -ErrorAction SilentlyContinue) { 'ComfyUI already running'; return }",
  "Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','C:\\ClaudeRunner\\comfyui_start.bat' -WindowStyle Hidden",
  "'ComfyUI start sent: ' + (Get-Date -Format s)",
].join("\r\n");

async function sceneInfo(sceneId: string) {
  const scene = await db.scene.findUniqueOrThrow({ where: { id: sceneId }, include: { scenario: { include: { project: true } } } });
  const project = scene.scenario.project;
  return { scene, project, tag: `${project.code}-S${pad(scene.order + 1)}` };
}

/**
 * Queue a ComfyUI job for one AI scene (replacing a job still waiting for it).
 * Tim 2026-12-07: a background of 내가 들어가는 영상 is looked for on Pixabay first (kind "stock", lib/stock.ts);
 * `stock: false` (a fix of a drawn picture) goes straight to ComfyUI; `words`: what the customer wants instead.
 * `fix`: a customer's fix (counted by sceneFix.fixRunning: "고치는 중", at most MAX_FIXING at once).
 */
export async function queueScene(sceneId: string, promptOverride?: string, opts: { stock?: boolean; words?: string | null; fix?: boolean } = {}) {
  const { scene, project } = await sceneInfo(sceneId);
  if (scene.choice !== "ai_image" && scene.choice !== "ai_video") return null;
  if (project.aiProvider !== "comfyui") return null; // Atlas: Tim uses the prompt there
  await db.aiJob.updateMany({
    where: { sceneId, step: { in: ACTIVE } },
    data: { step: "failed", error: "새 요청으로 바뀜" },
  });
  const text = promptOverride ?? scene.aiPrompt ?? scene.visual;
  if (project.making === "v4") {
    // The prompt already has the style sentence, the character card and "no text" (look.ts scenePrompt).
    const face = project.lookPhotoId && scene.face === "close" && project.aiRefConsent !== false ? project.lookPhotoId : null;
    // Tim 2026-12-04: before the customer approves the pictures, a moving scene is drawn as a picture
    // only; its clip is made from the approved picture afterwards (queueClip).
    const kind = scene.choice === "ai_video" && project.picturesOkAt ? "video" : "image";
    // the key is checked where the job runs (the Mac worker): Vercel, which queues most jobs, does not need it
    const stock = kind === "image" && project.videoKind === "talking" && (opts.stock ?? true);
    const edit = { ...(face ? { faceFix: face } : {}), ...(stock ? { stock: { words: opts.words?.trim() || null } } : {}), ...(opts.fix ? { fix: true } : {}) };
    return db.aiJob.create({
      data: {
        projectId: project.id,
        sceneId,
        provider: "comfyui",
        kind: stock ? "stock" : kind,
        step: stock ? "stock" : "wake",
        prompt: text,
        edit: Object.keys(edit).length ? edit : undefined,
        seed: Math.floor(Math.random() * 2 ** 31),
      },
    });
  }
  const ref = await refPhoto(scene, project);
  return db.aiJob.create({
    data: {
      projectId: project.id,
      sceneId,
      provider: "comfyui",
      kind: scene.choice === "ai_video" ? "video" : "image",
      step: "wake",
      prompt: ref ? photoPrompt(text) : withGuard(text),
      refShowingId: ref?.id ?? null,
      seed: Math.floor(Math.random() * 2 ** 31),
    },
  });
}

/**
 * Tim 2026-12-03 ("고객이 올린 사진 적용이 안 됩니다" → "사진 참고 그림도"):
 * when the customer's photo belongs to the scene, the AI starts from it instead of drawing from words.
 *   video: the photo itself is the first frame (LTX i2v) — "내 사진이 움직여요"
 *   image: the photo is redrawn in the story's style (Qwen Image Edit) — the person stays recognizable
 * The photo of the scene: the one the customer picked, otherwise the ones the scene plan linked to it.
 * Not used when the customer said no to "사진을 그림 그릴 때 참고해도 될까요?".
 */
async function refPhoto(
  scene: { showingIds: unknown; choiceShowingIds: unknown },
  project: { id: string; aiRefConsent: boolean | null },
) {
  if (project.aiRefConsent === false) return null;
  const picked = (scene.choiceShowingIds as string[] | null) ?? [];
  const ids = picked.length ? picked : ((scene.showingIds as string[] | null) ?? []);
  if (!ids.length) return null;
  // familyOk null = the customer has not said yet; only an explicit "넣지 않음" (false) keeps a photo out, as in
  // scenePlan.ts, which asks the consent question for these photos. Prisma's `{ not: false }` would also drop null.
  const photos = await db.showing.findMany({
    where: { id: { in: ids }, projectId: project.id, OR: [{ familyOk: null }, { familyOk: true }], mime: { startsWith: "image/" } },
  });
  return ids.map((id) => photos.find((x) => x.id === id)).find(Boolean) ?? null;
}

/** v4, after the pictures were approved: make the moving scene from its approved picture (no drawing). */
export async function queueClip(sceneId: string, assetId: string) {
  const { scene, project } = await sceneInfo(sceneId);
  if (scene.choice !== "ai_video" || project.aiProvider !== "comfyui") return null;
  await db.aiJob.updateMany({ where: { sceneId, step: { in: ACTIVE } }, data: { step: "failed", error: "새 요청으로 바뀜" } });
  return db.aiJob.create({
    data: { projectId: project.id, sceneId, provider: "comfyui", kind: "video", step: "wake", prompt: scene.aiPrompt ?? scene.visual, edit: { fromAsset: assetId }, seed: Math.floor(Math.random() * 2 ** 31) },
  });
}
const fromAssetOf = (job: { kind: string; edit: unknown }) => (job.kind === "video" ? ((job.edit as { fromAsset?: string } | null)?.fromAsset ?? null) : null);

/** On the Mac (worker): put the approved picture on the Work drive as the clip's first frame. */
async function writeFromAsset(job: { id: string; edit: unknown }, code: string, tag: string) {
  const asset = await db.sceneAsset.findUniqueOrThrow({ where: { id: fromAssetOf({ kind: "video", edit: job.edit })! } });
  const rel = path.join("10_Projects", "5_SayAndKeep", "_ai_runs", code, "clip_inputs", `${tag}-${Date.now()}.png`);
  const abs = path.join(WORK(), rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, await sharp(await loadFile(asset.filePath)).png().toBuffer(), { flag: "wx" });
  await mark(job.id, { imagePath: rel });
  return rel;
}

/** With the customer's own photo the face rule (AI_GUARD) does not apply: they want to see themselves. */
export function photoPrompt(prompt: string) {
  const plain = prompt.replace(`\n\nAvoid: ${AI_GUARD}.`, "").replace(AI_GUARD, "").trim();
  return `${plain}\n\nAvoid: text or letters.`;
}

const refInput = (job: { kind: string }, tag: string) => (job.kind === "video" ? `sayandkeep_${tag}.png` : `sayandkeep_${tag}_ref.png`);

/** On the Mac (worker): put the customer's photo on the Work drive, upright and at most 1600 px, for the PC. */
async function writeRef(job: { id: string; kind: string; refShowingId: string | null }, code: string, tag: string) {
  const photo = await db.showing.findUniqueOrThrow({ where: { id: job.refShowingId! } });
  const rel = path.join("10_Projects", "5_SayAndKeep", "_ai_runs", code, "ref_inputs", `${tag}-${Date.now()}.png`);
  const abs = path.join(WORK(), rel);
  await mkdir(path.dirname(abs), { recursive: true });
  const png = await sharp(await loadFile(photo.filePath)).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  await writeFile(abs, png, { flag: "wx" });
  // video: the i2v step reads the start picture by imagePath's name (sayandkeep_<tag>.png)
  await mark(job.id, { refPath: rel, ...(job.kind === "video" ? { imagePath: rel } : {}) });
  return rel;
}

/**
 * T18: how much the face fix changed the colors of the whole picture. Saturation = mean (max−min)/max,
 * clip = % of pixels at 250+. First site run: 0.39 → 0.70 (bad); fixes that looked fine: T17c 0.34 → 0.36,
 * T17d 0.17 → 0.20, 0.19 → 0.21, 0.19 → 0.25. Bad when saturation grows past ×1.4 (+0.02).
 */
export async function colorDrift(before: Buffer, after: Buffer) {
  const stats = async (b: Buffer) => {
    const { data } = await sharp(b).removeAlpha().resize(480).raw().toBuffer({ resolveWithObject: true });
    let s = 0;
    let clip = 0;
    const n = data.length / 3;
    for (let i = 0; i < data.length; i += 3) {
      const mx = Math.max(data[i], data[i + 1], data[i + 2]);
      const mn = Math.min(data[i], data[i + 1], data[i + 2]);
      s += mx ? (mx - mn) / mx : 0;
      if (mx >= 250) clip++;
    }
    return { sat: s / n, clip: (100 * clip) / n };
  };
  const [a, b] = await Promise.all([stats(before), stats(after)]);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  // Clip is reported only: watercolor paper turns pure white in fixes that looked fine (T17d 4 → 32%).
  return { sat: [r2(a.sat), r2(b.sat)], clip: [r2(a.clip), r2(b.clip)], bad: b.sat > a.sat * 1.4 + 0.02 };
}

/** v4: on the Mac (worker), put the customer's photo on the Work drive for the face fix (upright, at most 1600 px). */
async function writeFacePhoto(job: { id: string; edit: unknown }, code: string, tag: string) {
  const photo = await db.showing.findUniqueOrThrow({ where: { id: faceFixOf({ kind: "image", edit: job.edit })! } });
  const rel = path.join("10_Projects", "5_SayAndKeep", "_ai_runs", code, "ref_inputs", `${tag}-face-${Date.now()}.png`);
  const abs = path.join(WORK(), rel);
  await mkdir(path.dirname(abs), { recursive: true });
  const png = await sharp(await loadFile(photo.filePath)).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  await writeFile(abs, png, { flag: "wx" });
  await mark(job.id, { refPath: rel });
  return rel;
}

/** Every AI scene that has nothing yet (used when stage 8 opens). */
export async function queueAllAiScenes(projectId: string) {
  const sc = await db.scenario.findFirst({
    where: { projectId, status: "approved" },
    orderBy: { version: "desc" },
    include: { scenes: { include: { assets: true } } },
  });
  let n = 0;
  for (const s of sc?.scenes ?? []) {
    const hasVisual = s.assets.some((a) => a.kind === "visual" && ["ok", "review"].includes(a.status));
    const running = await db.aiJob.count({ where: { sceneId: s.id, step: { in: ACTIVE } } });
    if (!hasVisual && !running && (s.choice === "ai_image" || s.choice === "ai_video")) {
      if (await queueScene(s.id)) n++;
    }
  }
  return n;
}

const mark = (id: string, data: Partial<{ step: string; request: string | null; runs: string; imagePath: string; videoPath: string; refPath: string; error: string | null }>) =>
  db.aiJob.update({ where: { id }, data });

const pickFile = (files: string[] | undefined, exts: RegExp, prefix?: string) =>
  (files ?? []).filter((f) => exts.test(f)).find((f) => !prefix || path.basename(f).startsWith(prefix)) ??
  (files ?? []).filter((f) => exts.test(f)).at(-1);

/** Move one job forward by at most one step. Returns true while it still has work. */
async function advance(jobId: string): Promise<boolean> {
  const job = await db.aiJob.findUniqueOrThrow({ where: { id: jobId } });
  if (!ACTIVE.includes(job.step)) return false;
  const { scene, project, tag } = await sceneInfo(job.sceneId);
  const add = (name: string) => (job.runs ? `${job.runs},${name}` : name);
  if (job.kind === "stock") return stockStep(job, scene);

  // Waiting on a request: read its result.
  if (job.request) {
    const isJob = job.step === "copy" || job.step === "copy_up" || job.step === "copy_face";
    if (isJob) {
      const r = await readJob(job.request);
      if (r === null) return checkTimeout(job);
      if (r === "failed") return fail(job.id, "입력 파일 복사 실패 (Jobs 로그 확인)");
      if (job.step === "copy_up") return next(job.id, "upscale");
      if (job.step === "copy_face") return next(job.id, "face");
      if (job.kind === "lipsync") return next(job.id, "lipsync");
      return next(job.id, job.kind === "edit" || job.kind === "card" || (job.kind === "image" && job.refShowingId) ? "edit" : "i2v");
    }
    const res = await readResult(job.request);
    if (!res) return checkTimeout(job);
    if (job.step === "wake") {
      if (!res.ok || res.result?.windows_up === false) return fail(job.id, "RTX 5090 PC를 켜지 못함 (KB-013 9절)");
      return next(job.id, "ready");
    }
    if (job.step === "ready") {
      if (res.ok && res.result?.windows_port_8188_open) {
        if (job.kind === "video" && job.videoPath) return next(job.id, "upscale");
        // a customer photo, or an approved picture (v4 clip), skips drawing (t2i)
        return next(job.id, job.kind === "edit" || job.kind === "lipsync" || job.refShowingId || fromAssetOf(job) ? "copy" : "t2i");
      }
      // Not up yet: ask again after a short wait; after 2 minutes start ComfyUI once (KB-013 5절 B).
      const waited = (Date.now() - job.createdAt.getTime()) / 60000;
      const sentStart = job.runs.includes("-start-");
      if (waited > START_COMFY_AFTER_MIN && !sentStart) {
        const name = requestName(`${tag}-start`);
        await sendJob(name, START_COMFY_SCRIPT);
        await mark(job.id, { request: null, runs: add(name), error: "ComfyUI를 시작하는 중" });
        return true;
      }
      const sentAt = (Date.now() - job.updatedAt.getTime()) / 1000;
      if (sentAt < READY_RETRY_SEC) return true;
      await mark(job.id, { request: null, error: "ComfyUI 준비 기다리는 중" });
      return true;
    }
    const state = res.result?.state;
    if ((!res.ok || state !== "completed") && job.step === "upscale" && job.videoPath) {
      // First real test (2026-11-27): ComfyUI died loading SeedVR2 right after LTX.
      // Restart it and try once more on a clean GPU; after that, use the LTX clip as it is.
      const tries = job.runs.split(",").filter((n) => n.includes("-upscale-")).length;
      if (tries < 2) {
        const name = requestName(`${tag}-start`);
        await sendJob(name, START_COMFY_SCRIPT);
        await mark(job.id, { step: "ready", request: null, runs: add(name), error: "업스케일 중 ComfyUI가 멈춤 — 다시 켜고 한 번 더" });
        return true;
      }
      await mark(job.id, { step: "import", request: null, error: "업스케일 두 번 실패 — LTX 원본 영상을 씀" });
      return true;
    }
    if (!res.ok || state !== "completed") return fail(job.id, `ComfyUI ${state ?? "오류"}: ${res.error ?? ""}`.trim());
    const files = res.result?.files;
    if (job.step === "t2i") {
      const img = pickFile(files, /\.(png|jpe?g|webp)$/i);
      if (!img) return fail(job.id, "그림 파일이 없음");
      await mark(job.id, { imagePath: img });
      if (faceFixOf(job)) {
        await db.aiJob.update({ where: { id: job.id }, data: { edit: { ...(job.edit as object), drawn: img } } });
        return next(job.id, "copy_face");
      }
      return next(job.id, job.kind === "video" ? "copy" : "import");
    }
    if (job.step === "face") {
      const img = pickFile(files, /\.(png|jpe?g|webp)$/i, `${tag}_face`);
      if (!img) return fail(job.id, "얼굴 고친 그림 파일이 없음");
      // T18: the fast edit sometimes makes the whole picture much brighter and more colorful.
      // Then the drawn picture (right style, card face) is used and Tim is told.
      const info = (job.edit as { drawn?: string; faceTries?: number } | null) ?? {};
      const drawn = info.drawn;
      const drift = drawn ? await colorDrift(await readWorkFile(drawn, archiveOf(drawn, project.code)), await readWorkFile(img)).catch(() => null) : null;
      if (drawn && drift?.bad && (info.faceTries ?? 0) < 1) {
        // T18: it was the seed (7 more runs of the same scene were all fine) → once more with another seed.
        await db.event.create({ data: { projectId: job.projectId, type: "face_fix_color_drift", detail: { sceneId: job.sceneId, ...drift, retry: true } } });
        await db.aiJob.update({
          where: { id: job.id },
          data: { edit: { ...info, faceTries: (info.faceTries ?? 0) + 1 }, seed: (job.seed + 7919) % 2 ** 31, request: null, error: `얼굴 고친 그림 색이 크게 바뀜 (채도 ${drift.sat[0]}→${drift.sat[1]}) → 다른 시드로 한 번 더` },
        });
        return true; // still "face": sent again on the next move (the pictures are still in ComfyUI's input)
      }
      if (drawn && drift?.bad) {
        await db.event.create({ data: { projectId: job.projectId, type: "face_fix_color_drift", detail: { sceneId: job.sceneId, ...drift, kept: drawn, fixed: img } } });
        await mark(job.id, { imagePath: drawn, error: `얼굴 고친 그림 색이 크게 바뀜 → 그린 그림을 씀 (채도 ${drift.sat[0]}→${drift.sat[1]}, 하얗게 날아감 ${drift.clip[0]}→${drift.clip[1]}%)` });
      } else {
        await mark(job.id, { imagePath: img });
      }
      return next(job.id, job.kind === "video" ? "copy" : "import");
    }
    if (job.step === "edit") {
      const img = pickFile(files, /\.(png|jpe?g|webp)$/i, `${tag}_edit`);
      if (!img) return fail(job.id, "고친 그림 파일이 없음");
      await mark(job.id, { imagePath: img });
      return next(job.id, "import");
    }
    if (job.step === "lipsync") {
      const part = String(talkOf(job)?.part ?? 1).padStart(2, "0");
      const vid = pickFile(files, /\.(mp4|mov|webm)$/i, `${tag}_talk${part}`);
      if (!vid) return fail(job.id, "립싱크 영상 파일이 없음");
      await mark(job.id, { videoPath: vid });
      return next(job.id, "import");
    }
    if (job.step === "i2v") {
      const vid = pickFile(files, /\.(mp4|mov|webm)$/i, `${tag}_i2v`);
      if (!vid) return fail(job.id, "영상 파일이 없음");
      await mark(job.id, { videoPath: vid });
      // First real test (2026-11-27): SeedVR2 7B on a 7 s LTX clip crashed ComfyUI, then ran out of
      // memory, then froze the RTX 5090 (Tim had to reset it). Upscale is off unless VIDEO_UPSCALE=on;
      // the site's auto edit scales the clip to 1920×1080 anyway.
      return next(job.id, process.env.VIDEO_UPSCALE === "on" ? "copy_up" : "import");
    }
    if (job.step === "upscale") {
      const vid = pickFile(files, /\.(mp4|mov|webm)$/i, `${tag}_up`);
      if (!vid) return fail(job.id, "업스케일 파일이 없음");
      await mark(job.id, { videoPath: vid });
      return next(job.id, "import");
    }
    return true;
  }

  // Nothing sent yet for this step: send it.
  if (job.step === "import") {
    if (job.kind === "card") return importCard(job.id, project.code);
    if (job.kind === "broll") return importBroll(job.id, project.code);
    if (job.kind === "lipsync") return importTalk(job.id, project.code);
    return job.kind === "edit" ? importEdit(job.id, project.code) : importResult(job.id, project.code);
  }
  if (job.step === "lipsync") {
    // C4b: this story's B-roll pictures (Krea 2) are drawn first, so ComfyUI does not switch between the two big
    // models take by take
    if (await db.aiJob.count({ where: { projectId: job.projectId, kind: "broll", step: { in: ["wake", "ready", "t2i"] } } })) return true;
    // T25 (C35): six takes sent at once waited in ComfyUI's line and the last ones passed the 20 minutes.
    // One take on the PC at a time, oldest first; the step's clock starts when it is really sent.
    const sent = await db.aiJob.count({ where: { kind: "lipsync", step: "lipsync", request: { not: null }, id: { not: job.id } } });
    if (sent) return true;
    const first = await db.aiJob.findFirst({ where: { kind: "lipsync", step: "lipsync", request: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    if (first && first.id !== job.id) return true;
  }
  if (GPU_STEPS.includes(job.step) && !(await pcTurn(job))) return true; // waits its turn at the PC (nothing sent)
  if (!(await relayAlive())) {
    await mark(job.id, { error: `중계가 꺼져 있음 — ${RELAY_FIX}` });
    return true; // keep waiting; picked up when the relay is back
  }
  const name = requestName(`${tag}-${job.step}`);
  const prefix = `SayAndKeep/${project.code}/${tag}`;
  if (job.step === "wake") {
    await sendRequest(name, { action: "wake", wait: true, timeout: 300 });
  } else if (job.step === "ready") {
    await sendRequest(name, { action: "status" });
  } else if (job.step === "t2i" && project.making === "v4") {
    await sendRequest(name, {
      action: "comfy",
      workflow: WF.t2i,
      set: {
        "30:19.inputs.value": job.prompt,
        "30:3.inputs.seed": job.seed,
        "49.inputs.aspect_ratio": "16:9 (Widescreen)",
        "49.inputs.megapixels": 2, // 1928×1088 (HS1, T17)
        "30:24.inputs.value": false, // keep our wording exactly
        "30:23.inputs.value": false, // no LoRA: the style comes from the words (HS1)
        "29.inputs.filename_prefix": `${prefix}_img`,
      },
      wait: true,
      timeout: 900,
    });
  } else if (job.step === "copy_face") {
    const photo = job.refPath ?? (await writeFacePhoto(job, project.code, tag));
    const inp = faceInputs(job, tag);
    await sendJob(name, [copyToComfyInputScript(job.imagePath!, inp.scene), copyToComfyInputScript(photo, inp.photo)].join("\r\n"));
  } else if (job.step === "face") {
    const inp = faceInputs(job, tag);
    const size = await sharp(await readWorkFile(job.imagePath!, archiveOf(job.imagePath!, project.code))).metadata();
    await sendRequest(name, {
      action: "comfy",
      workflow: WF.edit2,
      set: {
        "202.inputs.width": size.width ?? 1928, // T53: back to the scene's own size
        "202.inputs.height": size.height ?? 1088,
        "41.inputs.image": inp.scene,
        "42.inputs.image": inp.photo,
        "170:151.inputs.prompt": faceFixPrompt(project),
        "170:149.inputs.prompt": EDIT_NEG,
        "170:169.inputs.seed": job.seed,
        "170:168.inputs.value": true, // fast mode only: full mode turned the hair gray (T17c)
        "195.inputs.filename_prefix": `${prefix}_face`,
      },
      wait: true,
      timeout: 540,
    });
  } else if (job.step === "t2i") {
    await sendRequest(name, {
      action: "comfy",
      workflow: WF.t2i,
      set: {
        "30:19.inputs.value": `${job.prompt}\nArt style: ${styleInEnglish(project.aiStyle)}`,
        "30:3.inputs.seed": job.seed,
        "49.inputs.aspect_ratio": "16:9 (Widescreen)",
        "30:24.inputs.value": false, // keep our wording (and the face rule) exactly
        "29.inputs.filename_prefix": `${prefix}_img`,
      },
      wait: true,
      timeout: 900,
    });
  } else if (job.step === "copy" && job.kind === "lipsync") {
    const rel = job.imagePath && job.refPath ? { imgRel: job.imagePath, audRel: job.refPath } : await writeTalkInputs(job, project.code, tag);
    const inp = talkInputs(job, tag);
    await sendJob(name, [copyToComfyInputScript(rel.imgRel, inp.img), copyToComfyInputScript(rel.audRel, inp.aud)].join("\r\n"));
  } else if (job.step === "lipsync" && (talkOf(job)!.model ?? TALK_MODEL) === "longcat") {
    // DEC-046: LongCat 1.6 (a 30.9 s take: 7 min 14 s on the RTX 5090 with ck attention, T39). The model is kept
    // on the take, so a take made again (another seed) and the import use the same one.
    const t = talkOf(job)!;
    const inp = talkInputs(job, tag);
    if (!t.model) await db.aiJob.update({ where: { id: job.id }, data: { edit: { ...((job.edit as object) ?? {}), talk: { ...t, model: "longcat" } } } });
    await sendRequest(name, {
      action: "comfy",
      workflow: WF.longcat,
      set: {
        "5.inputs.image": inp.img,
        "6.inputs.audio": inp.aud,
        "3.inputs.text": job.prompt || LIPSYNC_PROMPT,
        "9.inputs.width": LONGCAT_PX,
        "9.inputs.height": LONGCAT_PX,
        "9.inputs.max_segments": 0, // the whole voice
        "9.inputs.mix_alpha": 1, // Tim 2026-12-07: LongCat's own mouth ("Current setting")
        "9.inputs.seed": job.seed,
        "10.inputs.filename_prefix": `${prefix}_talk${String(t.part).padStart(2, "0")}`,
      },
      wait: true,
      timeout: 1800,
    });
  } else if (job.step === "lipsync") {
    const t = talkOf(job)!;
    const inp = talkInputs(job, tag);
    if (!t.model) await db.aiJob.update({ where: { id: job.id }, data: { edit: { ...((job.edit as object) ?? {}), talk: { ...t, model: "h3" } } } });
    await sendRequest(name, {
      action: "comfy",
      workflow: WF.lipsync,
      set: {
        "6.inputs.image": inp.img,
        "19.inputs.audio": inp.aud,
        "7.inputs.prompt": job.prompt || LIPSYNC_PROMPT,
        "7.inputs.width": CARD_PX,
        "7.inputs.height": CARD_PX,
        "7.inputs.length": lipsyncFrames((t.lead ?? 0) + t.dur + (t.tail ?? 0)),
        "2.inputs.strength_model": LIPSYNC_LORA, // T26: a smaller mouth
        "8.inputs.noise_seed": job.seed,
        "16.inputs.filename_prefix": `${prefix}_talk${String(t.part).padStart(2, "0")}`,
      },
      wait: true,
      timeout: 1200,
    });
  } else if (job.step === "copy" && job.kind === "edit") {
    await sendJob(name, copyToComfyInputScript(editInfo(job).inputPath, editInput(job, tag)));
  } else if (job.step === "copy" && fromAssetOf(job)) {
    const rel = job.imagePath ?? (await writeFromAsset(job, project.code, tag));
    await sendJob(name, copyToComfyInputScript(rel, `sayandkeep_${tag}.png`));
  } else if (job.step === "copy" && job.refShowingId) {
    const rel = job.refPath ?? (await writeRef(job, project.code, tag));
    await sendJob(name, copyToComfyInputScript(rel, refInput(job, tag)));
  } else if (job.step === "edit") {
    const fromPhoto = job.kind === "image";
    const card = job.kind === "card"; // ② the person card: the customer's photo → upper body on white, in color
    await sendRequest(name, {
      action: "comfy",
      workflow: WF.edit,
      set: {
        "41.inputs.image": fromPhoto || card ? refInput(job, tag) : editInput(job, tag),
        "170:151.inputs.prompt": card
          ? job.prompt
          : fromPhoto
          ? `Redraw this photo as a ${styleInEnglish(project.aiStyle)} for this scene: ${job.prompt}\nKeep the same person exactly: the same face, hair, age, body and clothes, so the family recognizes them.`
          : job.prompt,
        "170:149.inputs.prompt": "",
        "170:169.inputs.seed": job.seed,
        "170:168.inputs.value": true, // fast 4-step LoRA: 9–12 s, same quality for edits (T11)
        "195.inputs.filename_prefix": `${prefix}_edit`,
      },
      wait: true,
      timeout: 540,
    });
  } else if (job.step === "copy" || job.step === "copy_up") {
    const src = job.step === "copy" ? job.imagePath! : job.videoPath!;
    const inputName = `sayandkeep_${tag}${job.step === "copy" ? "" : "_i2v"}${path.extname(src)}`;
    await sendJob(name, copyToComfyInputScript(src, inputName));
  } else if (job.step === "i2v") {
    await sendRequest(name, {
      action: "comfy",
      workflow: WF.i2v,
      set: {
        "395.inputs.image": `sayandkeep_${tag}${path.extname(job.imagePath ?? ".png")}`,
        "398:376.inputs.value":
          project.making === "v4"
            ? `${lookOf(project).motion} ${scene.motion ?? "Very light wind and soft moving light; the person keeps the same pose."}`
            : `Use the provided start image as the first frame. Gentle, slow camera movement, calm and natural motion.${job.refShowingId ? " This is the customer's own photo: keep the people, faces and place exactly as they are." : ""} ${job.prompt}`,
        "398:362.inputs.value": Math.min(8, Math.max(3, scene.durationSec)),
        "398:339.inputs.noise_seed": job.seed,
        "398:338.inputs.noise_seed": job.seed + 1,
        "75.inputs.filename_prefix": `${prefix}_i2v`,
      },
      wait: true,
      timeout: 1800,
    });
  } else if (job.step === "upscale") {
    await sendRequest(name, {
      action: "comfy",
      workflow: WF.upscale,
      set: {
        "1.inputs.file": `sayandkeep_${tag}_i2v${path.extname(job.videoPath ?? ".mp4")}`,
        "75.inputs.filename_prefix": `${prefix}_up`,
      },
      wait: true,
      timeout: 2400,
    });
  }
  await mark(job.id, { request: name, runs: add(name), error: null });
  return true;
}

/** ② On the Mac (worker): the square card picture and this piece of the reading, on the Work drive. */
async function writeTalkInputs(job: { id: string; projectId: string; kind: string; edit: unknown }, code: string, tag: string) {
  const t = talkOf(job)!;
  const p = await db.project.findUniqueOrThrow({ where: { id: job.projectId } });
  const dir = path.join("10_Projects", "5_SayAndKeep", "_ai_runs", code, "talk_inputs");
  await mkdir(path.join(WORK(), dir), { recursive: true });
  const stem = `${tag}-p${String(t.part).padStart(2, "0")}-${Date.now()}`;
  const imgRel = path.join(dir, `${stem}.png`);
  const audRel = path.join(dir, `${stem}.wav`);
  const cardFile = p.talkCardPath ?? (p.lookPhotoId ? (await db.showing.findUniqueOrThrow({ where: { id: p.lookPhotoId } })).filePath : null);
  if (!cardFile) throw new Error("사람 카드도 사진도 없음");
  const square = await sharp(await loadFile(cardFile)).rotate().resize(CARD_PX, CARD_PX, { fit: "cover", position: "north" }).flatten({ background: "#ffffff" }).png().toBuffer();
  await writeFile(path.join(WORK(), imgRel), square, { flag: "wx" });
  const lead = t.lead ?? 0;
  if (t.take && t.readings) {
    // one take: silence for lead + dur, every reading of the take laid at its place on the video's timeline
    const files = await Promise.all(t.readings.map(async (r) => localPath((await db.sceneAsset.findUniqueOrThrow({ where: { id: r.readingId } })).filePath)));
    const total = (lead + t.dur).toFixed(3);
    const chains = t.readings.map((r, k) => `[${k + 1}:a]aformat=sample_rates=44100:channel_layouts=mono,adelay=${Math.round((lead + r.at) * 1000)}:all=1[r${k}]`);
    const mix = `[0:a]${t.readings.map((_, k) => `[r${k}]`).join("")}amix=inputs=${t.readings.length + 1}:duration=first:normalize=0[out]`;
    await runFile(FFMPEG_BIN, ["-n", "-v", "error", "-f", "lavfi", "-t", total, "-i", "anullsrc=r=44100:cl=mono", ...files.flatMap((f) => ["-i", f]), "-filter_complex", [...chains, mix].join(";"), "-map", "[out]", "-ac", "1", "-ar", "44100", path.join(WORK(), audRel)]);
  } else {
    const reading = await db.sceneAsset.findUniqueOrThrow({ where: { id: t.readingId } });
    await runFile(FFMPEG_BIN, ["-n", "-v", "error", "-ss", String(t.start), "-t", String(t.dur), "-i", await localPath(reading.filePath), "-af", `adelay=${Math.round(lead * 1000)}:all=1,apad=pad_dur=${t.tail ?? 0}`, "-ac", "1", "-ar", "44100", path.join(WORK(), audRel)]);
  }
  // the card size this take is made from (screen C: 640), so the edit shows the still card at the same sharpness
  await db.aiJob.update({ where: { id: job.id }, data: { imagePath: imgRel, refPath: audRel, edit: { ...((job.edit as object) ?? {}), talk: { ...t, cardPx: CARD_PX } } } });
  return { imgRel, audRel };
}

const archiveOf = (src: string, code: string) => {
  const fromName = src.match(/Relay\/out\/(.+?)_files\//)?.[1];
  return fromName ? path.join(WORK(), "10_Projects", "5_SayAndKeep", "_ai_runs", code, `${fromName.match(/-(\d{8})-/)?.[1] ?? "run"}_${fromName}`) : undefined;
};

/** ② the person card is in: kept on the project (and shown with the pictures as a "card" asset of the first scene). */
async function importCard(jobId: string, code: string) {
  const job = await db.aiJob.findUniqueOrThrow({ where: { id: jobId } });
  if (!job.imagePath) return fail(job.id, "사람 카드 그림이 없음");
  const data = await readWorkFile(job.imagePath, archiveOf(job.imagePath, code));
  const filePath = await saveFile(job.projectId, "image/png", await sharp(data).png().toBuffer());
  await db.sceneAsset.updateMany({ where: { sceneId: job.sceneId, kind: "card", status: { in: ["ok", "review"] } }, data: { status: "replaced" } });
  await db.sceneAsset.create({ data: { sceneId: job.sceneId, kind: "card", source: "ai", filePath, mime: "image/png", originalName: path.basename(job.imagePath), tool: "ComfyUI Qwen Edit", status: "ok" } });
  await db.project.update({ where: { id: job.projectId }, data: { talkCardPath: filePath } });
  for (const name of job.runs.split(",").filter(Boolean)) await archiveRun(code, name).catch(() => null);
  await mark(job.id, { step: "done", request: null, error: null });
  await db.event.create({ data: { projectId: job.projectId, type: "talk_card_done" } });
  await maybeReady(job.projectId);
  return false;
}

/** C4b: an AI B-roll picture is in — kept on its Broll row (it is not a picture of the scene). */
async function importBroll(jobId: string, code: string) {
  const job = await db.aiJob.findUniqueOrThrow({ where: { id: jobId } });
  const brollId = (job.edit as { broll?: string } | null)?.broll;
  if (!job.imagePath || !brollId) return fail(job.id, "B-roll 그림이 없음");
  const data = await readWorkFile(job.imagePath, archiveOf(job.imagePath, code));
  const filePath = await saveFile(job.projectId, "image/jpeg", await sharp(data).jpeg({ quality: 92 }).toBuffer());
  await db.broll.updateMany({ where: { id: brollId, projectId: job.projectId }, data: { filePath } });
  for (const name of job.runs.split(",").filter(Boolean)) await archiveRun(code, name).catch(() => null);
  await mark(job.id, { step: "done", request: null, error: null });
  await db.event.create({ data: { projectId: job.projectId, type: "broll_ai_done", detail: { brollId } } });
  await maybeReady(job.projectId);
  return false;
}

/** ② one lip-sync piece is in: a "talk" asset of its scene (the video uses the customer's own recording). */
async function importTalk(jobId: string, code: string) {
  const job = await db.aiJob.findUniqueOrThrow({ where: { id: jobId } });
  const t = talkOf(job);
  if (!job.videoPath || !t) return fail(job.id, "립싱크 영상이 없음");
  const longcat = t.model === "longcat";
  let data = await readWorkFile(job.videoPath, archiveOf(job.videoPath, code));
  if (longcat) {
    // DEC-046 (T36): LongCat cannot be told the last frame — dissolve the take's end into the card it was made
    // from, so it ends exactly on the photo (the edit and takeFraming below expect that)
    const card = job.imagePath ? path.join(WORK(), job.imagePath) : null;
    const tmp = await mkdtemp(path.join(os.tmpdir(), "sayandkeep-take-"));
    try {
      if (!card) throw new Error("no card");
      await writeFile(path.join(tmp, "take.mp4"), data);
      await endOnCard(path.join(tmp, "take.mp4"), card, path.join(tmp, "end.mp4"));
      data = await readFile(path.join(tmp, "end.mp4"));
    } catch (e) {
      await db.event.create({ data: { projectId: job.projectId, type: "take_end_fade_failed", detail: { part: t.part, error: String(e).slice(0, 300) } } });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  const filePath = await saveFile(job.projectId, "video/mp4", data);
  const name = `talk_p${String(t.part).padStart(2, "0")}.mp4`;
  const tool = longcat ? "ComfyUI LongCat 1.6" : "ComfyUI lipsync";
  // T25: a take that cut to a close-up (out of the photo's framing) is made again with another seed
  if (t.take) {
    const fr = await takeFraming(await localPath(filePath)).catch(() => null);
    const tries = t.try ?? 0;
    if (fr && fr.off > TAKE_OFF_MAX) {
      const detail = { part: t.part, off: Math.round(fr.off * 100), worst: Math.round(fr.worst), try: tries };
      if (tries < TAKE_REDO_MAX) {
        await db.sceneAsset.create({ data: { sceneId: job.sceneId, kind: "talk", source: "ai", filePath, mime: "video/mp4", originalName: name, tool, status: "rejected", note: `framing off ${detail.off}%` } });
        for (const n of job.runs.split(",").filter(Boolean)) await archiveRun(code, n).catch(() => null);
        await mark(job.id, { step: "replaced", request: null, error: `사진 구도에서 벗어남 ${detail.off}% — 다시 만듦` });
        await db.aiJob.create({
          data: { projectId: job.projectId, sceneId: job.sceneId, provider: job.provider, kind: "lipsync", step: "wake", prompt: job.prompt, edit: { talk: { ...t, try: tries + 1 } }, seed: Math.floor(Math.random() * 2 ** 31) },
        });
        await db.event.create({ data: { projectId: job.projectId, type: "take_redo", detail } });
        return false;
      }
      // out of tries: keep it (better than no person) and tell Tim
      await db.event.create({ data: { projectId: job.projectId, type: "take_framing_bad", detail } });
    }
  }
  await db.sceneAsset.updateMany({ where: { sceneId: job.sceneId, kind: "talk", originalName: name, status: "ok" }, data: { status: "replaced" } });
  await db.sceneAsset.create({ data: { sceneId: job.sceneId, kind: "talk", source: "ai", filePath, mime: "video/mp4", originalName: name, tool, status: "ok" } });
  for (const n of job.runs.split(",").filter(Boolean)) await archiveRun(code, n).catch(() => null);
  await mark(job.id, { step: "done", request: null, error: null });
  await db.event.create({ data: { projectId: job.projectId, type: "ai_job_done", detail: { sceneId: job.sceneId, kind: "lipsync", part: t.part } } });
  await maybeReady(job.projectId);
  return false;
}

/**
 * Tim 2026-12-07: a talking background from Pixabay (lib/stock.ts). Found → a "visual" asset like a ComfyUI
 * picture (tool "Pixabay"); nothing fits or anything fails → the same job goes on as a ComfyUI picture.
 */
async function stockStep(job: { id: string; projectId: string; sceneId: string; edit: unknown }, scene: { id: string; visual: string; narration: string }) {
  const words = (job.edit as { stock?: { words?: string | null } } | null)?.stock?.words ?? null;
  const toComfy = (why: string) => mark(job.id, { step: "wake", error: why }).then(() => db.aiJob.update({ where: { id: job.id }, data: { kind: "image" } })).then(() => true);
  try {
    if (!stockOn()) return toComfy("Pixabay 키 없음 — 그림으로 그림");
    const exclude = await usedStock(job.projectId);
    const pick = await findStock({ projectId: job.projectId, visual: scene.visual, narration: scene.narration, words, exclude });
    if (!pick) return toComfy("Pixabay에 맞는 화면이 없어 그림으로 그림");
    const { filePath, name } = await fetchStock(job.projectId, pick);
    await addAsset({ sceneId: job.sceneId, kind: "visual", source: "ai", filePath, mime: "video/mp4", originalName: name, tool: "Pixabay" });
    await mark(job.id, { step: "done", request: null, error: null });
    // the record for a Content ID dispute: which clip, by whom, where
    await db.event.create({
      data: { projectId: job.projectId, type: "stock_used", detail: { sceneId: job.sceneId, pixabayId: pick.id, user: pick.user, page: pick.pageURL, duration: pick.duration, reason: pick.reason, words } },
    });
    await maybeReady(job.projectId);
    return false;
  } catch (e) {
    return toComfy(`Pixabay 오류 — 그림으로 그림: ${e instanceof Error ? e.message : "알 수 없음"}`.slice(0, 300));
  }
}

async function next(id: string, step: string) {
  await mark(id, { step, request: null });
  return true;
}

async function fail(id: string, error: string) {
  await mark(id, { step: "failed", error: error.slice(0, 400) });
  const job = await db.aiJob.findUniqueOrThrow({ where: { id }, include: { project: true } });
  // Keep the evidence: failed runs are archived like finished ones.
  for (const name of job.runs.split(",").filter(Boolean)) await archiveRun(job.project.code, name).catch(() => null);
  await db.event.create({ data: { projectId: job.projectId, type: "ai_job_failed", detail: { sceneId: job.sceneId, error } } });
  return false;
}

async function checkTimeout(job: { id: string; step: string; updatedAt: Date }) {
  const min = (Date.now() - job.updatedAt.getTime()) / 60000;
  if (min > (STEP_TIMEOUT_MIN[job.step] ?? 30)) return fail(job.id, `${job.step} 단계가 ${Math.round(min)}분 넘게 끝나지 않음`);
  return true;
}

async function importResult(jobId: string, code: string) {
  const job = await db.aiJob.findUniqueOrThrow({ where: { id: jobId } });
  const src = job.kind === "video" ? job.videoPath : job.imagePath;
  if (!src) return fail(job.id, "가져올 파일이 없음");
  const fromName = src.match(/Relay\/out\/(.+?)_files\//)?.[1];
  const project = await db.project.findUniqueOrThrow({ where: { id: job.projectId } });
  const archive = fromName
    ? path.join(WORK(), "10_Projects", "5_SayAndKeep", "_ai_runs", project.code, `${fromName.match(/-(\d{8})-/)?.[1] ?? "run"}_${fromName}`)
    : undefined;
  const data = await readWorkFile(src, archive);
  const ext = path.extname(src).toLowerCase();
  const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : /\.jpe?g/.test(ext) ? "image/jpeg" : ext === ".mov" ? "video/quicktime" : "video/mp4";
  const filePath = await saveFile(job.projectId, mime, data);
  await addAsset({ sceneId: job.sceneId, kind: "visual", source: "ai", filePath, mime, originalName: path.basename(src), tool: "ComfyUI" });
  // Relay/out is temporary: move this job's runs into the project's archive (KB-013 6절).
  for (const name of job.runs.split(",").filter(Boolean)) await archiveRun(code, name).catch(() => null);
  await mark(job.id, { step: "done", request: null, ...(job.error?.startsWith("업스케일") ? {} : { error: null }) });
  await db.event.create({ data: { projectId: job.projectId, type: "ai_job_done", detail: { sceneId: job.sceneId, kind: job.kind } } });
  await maybeReady(job.projectId);
  return false;
}

/** Feature A: paste only what changed near the circle onto the original, then show it to the customer. */
async function importEdit(jobId: string, code: string) {
  const job = await db.aiJob.findUniqueOrThrow({ where: { id: jobId } });
  const info = editInfo(job);
  if (!job.imagePath || !info) return fail(job.id, "가져올 고친 그림이 없음");
  const fromName = job.imagePath.match(/Relay\/out\/(.+?)_files\//)?.[1];
  const archive = fromName
    ? path.join(WORK(), "10_Projects", "5_SayAndKeep", "_ai_runs", code, `${fromName.match(/-(\d{8})-/)?.[1] ?? "run"}_${fromName}`)
    : undefined;
  const edited = await readWorkFile(job.imagePath, archive);
  const source = await db.sceneAsset.findUniqueOrThrow({ where: { id: info.sourceAssetId } });
  const t0 = job.createdAt.getTime();
  const { png, outsidePct, outsideMean } = await smartPaste(await loadFile(source.filePath), edited, info.mark, info.scope);
  const filePath = await saveFile(job.projectId, "image/png", png);
  const asset = await addAsset({ sceneId: job.sceneId, kind: "visual", source: "ai", filePath, mime: "image/png", originalName: path.basename(job.imagePath), tool: "ComfyUI Qwen Edit" });
  // Before showing (설계 v2 6절): Qwen changing a lot outside the circle means the words and the
  // circle probably did not match (T10 E6: 22.7%). The smart paste already threw that away; Tim is told.
  const check = { outsidePct, outsideMean, sec: Math.round((Date.now() - t0) / 1000) };
  await db.sceneAsset.update({
    where: { id: asset.id },
    data: { parentAssetId: source.id, mark: info.mark, editPlan: source.editPlan, editPrompt: source.editPrompt, editScope: source.editScope, check },
  });
  for (const name of job.runs.split(",").filter(Boolean)) await archiveRun(code, name).catch(() => null);
  await mark(job.id, { step: "done", request: null, error: null });
  await db.event.create({ data: { projectId: job.projectId, type: "ai_fix_done", detail: { sceneId: job.sceneId, ...check } } });
  if (outsidePct > 10) await db.event.create({ data: { projectId: job.projectId, type: "ai_fix_check", detail: { sceneId: job.sceneId, assetId: asset.id, outsidePct } } });
  await maybeReady(job.projectId);
  return false;
}

const running = new Set<string>();

/** Advance all jobs of a project until none are left (or 90 minutes). Safe to call twice. */
export async function runAiJobs(projectId: string) {
  // On Vercel the job stays in the DB; the Mac worker (scripts/worker.ts) runs it next to the relay.
  if (onVercel()) return;
  if (running.has(projectId)) return;
  running.add(projectId);
  try {
    const until = Date.now() + 90 * 60 * 1000;
    while (Date.now() < until) {
      const jobs = await db.aiJob.findMany({ where: { projectId, step: { in: ACTIVE } }, orderBy: { createdAt: "asc" } });
      if (!jobs.length) break;
      for (const j of jobs) {
        try {
          // Keep going while the job moves (result read → next step sent → quick result read),
          // instead of one move per tick. First site test (2026-12-02): a fix took 46–51 s,
          // about 25 s of it waiting for the next tick between steps.
          let before = { step: j.step, request: j.request };
          for (let k = 0; k < 8; k++) {
            await advance(j.id);
            const after = await db.aiJob.findUniqueOrThrow({ where: { id: j.id }, select: { step: true, request: true } });
            if (!ACTIVE.includes(after.step) || (after.step === before.step && after.request === before.request)) break;
            before = after;
          }
        } catch (e) {
          await fail(j.id, e instanceof Error ? e.message : "알 수 없는 오류");
        }
      }
      // A customer is waiting on a fix (A5, "30초 안"): look again every second. Others: every 5 s.
      await new Promise((r) => setTimeout(r, jobs.some((j) => j.kind === "edit") ? 1000 : 5000));
    }
  } finally {
    running.delete(projectId);
  }
}

/** Run in the background after the response (or right away outside a request). */
export async function scheduleAiJobs(projectId: string) {
  try {
    const { after } = await import("next/server");
    after(() => runAiJobs(projectId));
  } catch {
    void runAiJobs(projectId);
  }
}

/** "다시 만들어 주세요": fold the customer's words into the prompt (Claude), keeping the face rule. */
export async function revisePrompt(prompt: string, note: string, v4 = false, projectId?: string) {
  if (!hasClaudeCredentials() || !note.trim()) return prompt;
  try {
    const res = await new Anthropic().messages.create({
      model: claudeModel(),
      max_tokens: 2000,
      // v4: the prompt holds the style sentence and the main character's card (the customer is drawn on purpose)
      system: v4
        ? "You rewrite an English prompt for an image model. Apply the customer's request (written in Korean) to the scene and keep everything else: keep the art-style sentence at the start, the description of the main character and the last sentence about no text exactly as they are. A color sentence that starts with \"Painted\" and the \"In the background:\" sentence also stay as they are, unless the customer asks to change the time of day, the colors or the place; then rewrite only those to match. Reply with the new prompt only."
        : "You rewrite an English prompt for an image model. Apply the customer's request (written in Korean) and keep everything else. Never show recognizable faces of real people; keep people seen from behind, as hands or distant silhouettes. No text or letters in the image. Reply with the new prompt only.",
      messages: [{ role: "user", content: `<prompt>\n${prompt.replace(`\n\nAvoid: ${AI_GUARD}.`, "")}\n</prompt>\n<customer_request>\n${note}\n</customer_request>` }],
    });
    await logClaude(projectId, "revise_prompt", res);
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
    return text ? (v4 ? text : withGuard(text)) : prompt;
  } catch {
    return prompt;
  }
}
