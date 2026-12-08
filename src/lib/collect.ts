import { customerVoice } from "./reader";
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "./db";
import { loadFile } from "./storage";
import { configuredProvider, transcribeBuffer } from "./transcribe";
import { CHOICE_LABEL, type Choice } from "./scenePlan";
import { METHOD_LABEL, SOUND_LABEL, type Method } from "./scenario";

/**
 * Stage 8 (DEC-007, 영상 제작 준비 단계 설계 v1 §4): the scene table becomes a
 * checklist. Every scene needs a picture or clip (unless it is a title card)
 * and, when the customer reads the script, a narration recording. When all is
 * collected the project is "제작 준비 완료" and Tim exports the production
 * package into the Work folder (01_Plan ~ 04_Audio).
 */

export const MAX_AI_REDOS = 2;

export async function approvedScenario(projectId: string) {
  return db.scenario.findFirst({
    where: { projectId, status: "approved" },
    orderBy: { version: "desc" },
    include: {
      scenes: {
        orderBy: { order: "asc" },
        include: { assets: { where: { status: { notIn: ["replaced"] } }, orderBy: { createdAt: "desc" } } },
      },
    },
  });
}
type Sc = NonNullable<Awaited<ReturnType<typeof approvedScenario>>>;
type SceneWith = Sc["scenes"][number];

export type Part = "done" | "review" | "redo" | "waiting_customer" | "waiting_tim" | "none";

/** Who provides the narration for a scene: the customer reads it, Tim makes it (Typecast), or none. */
export function narrationBy(scene: SceneWith, voice: string | null): "customer" | "tim" | null {
  if (scene.sound !== "narration" || !scene.narration.trim()) return null;
  return customerVoice(voice) ? "customer" : "tim"; // DEC-042 D2: self_read / self_original (older: self)
}

export function sceneState(scene: SceneWith, voice: string | null, showingOk: (id: string) => boolean) {
  const visuals = scene.assets.filter((a) => a.kind === "visual" && a.status !== "rejected" && a.status !== "gone"); // gone: a ② background photo deleted after the video
  const latest = visuals[0];
  let visual: Part;
  if (scene.choice === "title_card" || scene.choice === "mood") visual = "done"; // mood: screen C, the mood video is the background (no picture to make)
  else if (scene.choice === "customer_media" && ((scene.choiceShowingIds as string[] | null) ?? []).some(showingOk)) visual = "done";
  else if (latest?.status === "ok") visual = "done";
  else if (latest?.status === "review") visual = "review";
  else if (latest?.status === "redo") visual = "redo";
  else if (scene.choice === "shoot_self" || scene.choice === "customer_media") visual = "waiting_customer";
  else visual = "waiting_tim"; // ai_image, ai_video, shoot_tim
  const by = narrationBy(scene, voice);
  const narr = scene.assets.find((a) => a.kind === "narration" && a.status !== "rejected");
  const narration: Part = !by ? "none" : narr ? "done" : by === "customer" ? "waiting_customer" : "waiting_tim";
  const redos = scene.assets.filter((a) => a.kind === "visual" && a.status === "redo").length;
  return { visual, narration, latestVisual: latest ?? null, narrationAsset: narr ?? null, narrationBy: by, redos };
}

export async function collectProgress(projectId: string) {
  const [sc, project, showings] = await Promise.all([
    approvedScenario(projectId),
    db.project.findUniqueOrThrow({ where: { id: projectId } }),
    db.showing.findMany({ where: { projectId } }),
  ]);
  if (!sc) return null;
  const showingOk = (id: string) => showings.some((s) => s.id === id && s.familyOk !== false);
  const rows = sc.scenes.map((s) => ({ scene: s, ...sceneState(s, project.narrationVoice, showingOk) }));
  const isDone = (r: (typeof rows)[number]) => r.visual === "done" && (r.narration === "done" || r.narration === "none");
  return { scenario: sc, project, rows, done: rows.filter(isDone).length, total: rows.length, allDone: rows.every(isDone) };
}

/** After every change: when everything is in, the project is ready for editing. */
export async function maybeReady(projectId: string) {
  const p = await collectProgress(projectId);
  if (!p) return;
  // Tim 2026-12-04: v4 shows the pictures first; the video waits until they are approved
  // and every clip from them is made (a clip that failed leaves its approved picture).
  if (p.project.making === "v4" && p.project.status === "collecting_assets") {
    const { ACTIVE } = await import("./aiGen");
    if (await db.aiJob.count({ where: { projectId, step: { in: ACTIVE } } })) return;
    if (!p.project.picturesOkAt) {
      // Screen C (C4): no scene pictures — once the reading and the person card are in, the customer may add photos
      const { screenC } = await import("./talking");
      if (screenC(p.project)) {
        if (p.allDone) {
          const { photosIn } = await import("./pictures");
          await photosIn(projectId);
        }
        return;
      }
      const pictured = p.rows.every((r) => r.visual === "done" || r.visual === "review");
      if (pictured && p.rows.some((r) => r.visual === "review")) {
        const { picturesIn } = await import("./pictures");
        await picturesIn(projectId);
      }
      return;
    }
    // Tim 2026-12-06: 내가 들어가는 영상 with 성우 — the lip-sync starts once Tim's Typecast narration is all in
    // (at the pictures' approval it waits for it); before the video is put together
    if (p.project.videoKind === "talking" && !(await db.aiJob.count({ where: { projectId, kind: "lipsync" } }))) {
      const { queueLipsync } = await import("./talking");
      if (await queueLipsync(projectId)) {
        const { scheduleAiJobs } = await import("./aiGen");
        await scheduleAiJobs(projectId);
        return;
      }
    }
  }
  if (p.allDone && p.project.status === "collecting_assets") {
    await db.project.update({ where: { id: projectId }, data: { status: "assets_ready" } });
    await db.event.create({ data: { projectId, type: "assets_ready" } });
    // DEC-008: the site edits the video by default; "resolve" projects wait for Tim's export.
    if (p.project.editMode === "auto") await scheduleRender(projectId);
  } else if (!p.allDone && p.project.status === "assets_ready") {
    await db.project.update({ where: { id: projectId }, data: { status: "collecting_assets" } });
  }
}

/** Render in the background after the response (or right away outside a request, e.g. scripts). */
export async function scheduleRender(projectId: string) {
  const { renderAutoVideo } = await import("./autoEdit");
  try {
    const { after } = await import("next/server");
    after(() => renderAutoVideo(projectId));
  } catch {
    await renderAutoVideo(projectId);
  }
}

const norm = (x: string) => x.replace(/[\s.,!?…·'"“”‘’~\-]/g, "");

/** How close a recording is to the script: 1 - edit distance / length (characters, Korean-friendly). */
export function scriptMatch(script: string, heard: string) {
  const a = norm(script);
  const b = norm(heard);
  if (!a.length) return 1;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return Math.max(0, 1 - prev[b.length] / Math.max(a.length, b.length));
}

/** Save one collected file for a scene. Older files of the same kind are kept but marked "replaced". */
export async function addAsset(input: {
  sceneId: string;
  kind: "visual" | "narration";
  source: "customer" | "helper" | "tim" | "ai";
  participantId?: string | null;
  filePath: string;
  mime: string;
  originalName: string;
  tool?: string | null;
  audio?: Buffer;
}) {
  const scene = await db.scene.findUniqueOrThrow({ where: { id: input.sceneId }, include: { scenario: { select: { project: { select: { making: true, picturesOkAt: true } } } } } });
  let transcript: string | null = null;
  let match: number | null = null;
  if (input.kind === "narration" && input.audio) {
    const provider = configuredProvider();
    if (provider) {
      try {
        transcript = (await transcribeBuffer(provider, input.audio, input.mime)).text;
        match = scriptMatch(scene.narration, transcript);
      } catch {
        transcript = null; // Tim can still listen; the check is a help, not a gate
      }
    }
  }
  await db.sceneAsset.updateMany({
    // "redo" rows stay as they are: they count the customer's redo requests (at most 2).
    where: { sceneId: scene.id, kind: input.kind, status: { in: ["ok", "review"] } },
    data: { status: "replaced" },
  });
  // AI pictures are shown to the customer first (DEC-007 4). The customer's own files are theirs.
  // Design v4: Tim 2026-12-04 — the pictures are shown to the customer before the video (all on one
  // page, approved together); the clips made from them after that are not asked about.
  const v4 = scene.scenario.project.making === "v4";
  // Tim 2026-12-07: a Pixabay background clip (talking) is shown like a picture
  const shown = input.mime.startsWith("image/") || input.tool === "Pixabay";
  const status = input.source === "ai" && (!v4 || (input.kind === "visual" && !scene.scenario.project.picturesOkAt && shown)) ? "review" : "ok";
  const asset = await db.sceneAsset.create({
    data: {
      sceneId: scene.id,
      kind: input.kind,
      source: input.source,
      participantId: input.participantId ?? null,
      filePath: input.filePath,
      mime: input.mime,
      originalName: input.originalName.slice(0, 200),
      tool: input.tool ?? null,
      transcript,
      match,
      status,
    },
  });
  return asset;
}

// ---------------------------------------------------------------------------
// Production package (설계 v1 §4): Work/10_Projects/5_SayAndKeep/<Name>/01_Plan … 07_Final
// Never overwrites: an existing folder gets _v2, _v3 …; files are written with "wx".
// ---------------------------------------------------------------------------

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/heic": "heic",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};
const ext = (mime: string) => EXT[mime.split(";")[0]] ?? "bin";
const pad = (n: number) => String(n).padStart(2, "0");

export const exportRoot = () => path.resolve(process.env.EXPORT_ROOT || "/Volumes/work/10_Projects/5_SayAndKeep");

export function safeFolderName(name: string) {
  return name.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);
}

async function exists(p: string) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function put(file: string, data: Buffer | string) {
  await writeFile(file, data, { flag: "wx" });
}

export async function exportPackage(projectId: string, wantedName: string) {
  const p = await collectProgress(projectId);
  if (!p) throw new Error("확정된 시나리오가 없습니다.");
  const base = safeFolderName(wantedName);
  if (!base) throw new Error("폴더 이름은 영어·숫자·_·- 만 됩니다.");
  const root = exportRoot();
  let dir = path.join(root, base);
  for (let v = 2; await exists(dir); v++) dir = path.join(root, `${base}_v${v}`);
  for (const sub of ["01_Plan", "02_Source", "03_AI", "04_Audio", "05_Edit", "06_Render", "07_Final"]) {
    await mkdir(path.join(dir, sub), { recursive: true });
  }

  const { project, rows, scenario } = p;
  const [draft, showings, tellings, subject] = await Promise.all([
    db.draft.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } }),
    db.showing.findMany({ where: { projectId } }),
    db.telling.findMany({ where: { projectId } }),
    db.participant.findFirst({ where: { projectId, role: "subject" } }),
  ]);
  const plan = await db.plan.findFirst({ where: { projectId, status: "confirmed" }, orderBy: { version: "desc" } });
  const title = plan?.chosenTitle ?? draft?.title ?? project.code;
  const manifest: { scene: number; file: string; kind: string; from: string }[] = [];
  const copyInto = async (sub: string, name: string, rel: string, scene: number, kind: string, from: string) => {
    const target = path.join(dir, sub, name);
    await mkdir(path.dirname(target), { recursive: true });
    await put(target, await loadFile(rel));
    manifest.push({ scene, file: path.join(sub, name), kind, from });
  };

  for (const [i, r] of rows.entries()) {
    const n = `S${pad(i + 1)}`;
    const s = r.scene;
    if (s.choice === "customer_media") {
      const ids = ((s.choiceShowingIds as string[] | null) ?? []).filter((id) => showings.some((x) => x.id === id && x.familyOk !== false));
      for (const [k, id] of ids.entries()) {
        const sh = showings.find((x) => x.id === id)!;
        await copyInto("02_Source", `${n}_customer_${k + 1}.${ext(sh.mime)}`, sh.filePath, i + 1, "visual", "customer media");
      }
    }
    const v = r.latestVisual;
    if (v && v.status === "ok") {
      const sub = v.source === "ai" ? path.join("03_AI", safeFolderName(v.tool ?? "AI") || "AI") : "02_Source";
      await copyInto(sub, `${n}_${v.source === "ai" ? "ai" : "shot"}.${ext(v.mime)}`, v.filePath, i + 1, "visual", v.source);
    }
    if (r.narrationAsset) {
      const a = r.narrationAsset;
      await copyInto("04_Audio", `${n}_narration_${a.source === "customer" ? "customer" : safeFolderName(a.tool ?? "tim")}.${ext(a.mime)}`, a.filePath, i + 1, "narration", a.source);
    }
    if (s.sound === "original" && s.originalTellingId) {
      const t = tellings.find((x) => x.id === s.originalTellingId);
      if (t?.audioPath) await copyInto("02_Source", `${n}_original_voice.${ext(t.audioMime ?? "audio/webm")}`, t.audioPath, i + 1, "original voice", "customer recording");
    }
  }

  const total = rows.reduce((n, r) => n + r.scene.durationSec, 0);
  const line = (r: (typeof rows)[number], i: number) => {
    const s = r.scene;
    const heard = s.sound === "original" ? `(실제 목소리) ${s.originalQuote}` : s.sound === "music" ? "(음악만)" : s.narration;
    return `| S${pad(i + 1)} | ${s.durationSec}s | ${SOUND_LABEL[s.sound] ?? s.sound} | ${heard.replace(/\|/g, "/")} | ${s.visual.replace(/\|/g, "/")} | ${CHOICE_LABEL[s.choice as Choice] ?? METHOD_LABEL[s.method as Method] ?? s.method} |`;
  };
  const csvCell = (x: string | number) => `"${String(x).split('"').join('""')}"`;
  const plan01 = path.join(dir, "01_Plan");
  await put(
    path.join(plan01, "script_v1.md"),
    `# ${title} — 대본 (내레이션)\n\n고객: ${subject?.name ?? ""} (${project.code}) · 내레이션: ${project.narrationVoice ?? "-"}\n\n` +
      rows
        .map((r, i) => {
          const s = r.scene;
          const text = s.sound === "original" ? `(어르신 실제 목소리) “${s.originalQuote}”` : s.sound === "music" ? "(음악만)" : s.narration;
          return `**S${pad(i + 1)}** (${s.durationSec}초)\n${text}\n`;
        })
        .join("\n"),
  );
  await put(
    path.join(plan01, "scenario_v1.md"),
    `# ${title} — 시나리오 v${scenario.version}\n\n${rows.length}장면 · ${total}초\n\n| 장면 | 길이 | 소리 | 들릴 말 | 보일 것 | 방법 |\n|---|---|---|---|---|---|\n${rows.map(line).join("\n")}\n`,
  );
  await put(
    path.join(plan01, "scenes_v1.csv"),
    "﻿" +
      [
        ["scene", "seconds", "sound", "narration", "original_quote", "visual", "choice"].join(","),
        ...rows.map((r, i) =>
          [`S${pad(i + 1)}`, r.scene.durationSec, r.scene.sound, r.scene.narration, r.scene.originalQuote ?? "", r.scene.visual, r.scene.choice ?? ""].map(csvCell).join(","),
        ),
      ].join("\n"),
  );
  await put(
    path.join(plan01, "ai_prompts_v1.md"),
    `# AI 프롬프트 (그림체: ${project.aiStyle})\n\n참고 사진 사용 동의: ${project.aiRefConsent === null ? "-" : project.aiRefConsent ? "예" : "아니오"}\n\n` +
      rows
        .filter((r) => r.scene.choice === "ai_image" || r.scene.choice === "ai_video")
        .map((r) => `## S${pad(r.scene.order + 1)} (${r.scene.choice})\n${r.scene.personNote ? `인물: ${r.scene.personNote}\n\n` : ""}\`\`\`\n${r.scene.aiPrompt ?? ""}\n\`\`\`\n`)
        .join("\n"),
  );
  await put(
    path.join(plan01, "shot_guides_v1.md"),
    `# 촬영 안내\n\n` +
      rows
        .filter((r) => r.scene.shotGuide && (r.scene.choice === "shoot_self" || r.scene.choice === "shoot_tim"))
        .map((r) => `## S${pad(r.scene.order + 1)}\n${r.scene.shotGuide}\n`)
        .join("\n"),
  );
  if (draft) {
    await put(
      path.join(plan01, "story_text_v1.md"),
      `# ${draft.title}\n\n(확정된 이야기 글 v${draft.version})\n\n` + draft.paragraphs.map((x) => `${x.heading ? `## ${x.heading}\n\n` : ""}${x.text}\n`).join("\n"),
    );
  }
  if (project.autoVideoPath) {
    await copyInto("06_Render", `${base}_auto_v1.mp4`, project.autoVideoPath, 0, "auto edited video", "site");
  }
  await put(path.join(dir, "01_Plan", "manifest_v1.json"), JSON.stringify({ project: project.code, title, exportedAt: new Date().toISOString(), files: manifest }, null, 2));
  await put(
    path.join(dir, "_VAULT_LINK.md"),
    `# ${project.code} ${title} → vault 안내\n\nSayAndKeep 고객 작품. 기획·결정·진행 기록: \`60_Vault/YouTubeStudioBiz/\` (홈 \`00_홈.md\`, 작업기록 \`01_작업기록/\`)\n오늘 작업 기록은 \`60_Vault/AIFilmStudio/70_Daily/YYYY-MM-DD_<AI이름>.md\`. (규칙: \`_System/AI_RULES.md\`)\n`,
  );
  await put(
    path.join(dir, "README.md"),
    `# ${title} (${project.code})\n\nSayAndKeep 사이트에서 내보낸 제작 꾸러미 (${new Date().toISOString().slice(0, 10)}).\n\n- 01_Plan: 대본, 시나리오(장면표), AI 프롬프트, 촬영 안내, 확정 이야기 글, manifest\n- 02_Source: 고객이 준 사진·영상·찍은 것·실제 목소리 (원본, 수정 금지)\n- 03_AI/<도구>: AI로 만든 그림·영상\n- 04_Audio: 내레이션\n- 05_Edit ~ 07_Final: 편집부터 (사이트 범위 밖)\n\n파일 이름 앞의 S01, S02 … 는 장면 번호다.\n`,
  );
  return { dir, files: manifest.length };
}
