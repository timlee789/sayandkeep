"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { currentScenario, reviseScenario } from "@/lib/scenario";
import { CHOICES, planIssues, prepareScenePlan, VOICE_LABEL, type Choice } from "@/lib/scenePlan";
import { MAX_AI_REDOS, maybeReady } from "@/lib/collect";
import { MAX_PICTURE_FIXES } from "@/lib/extras";
import { queueScene, revisePrompt, runAiJobs } from "@/lib/aiGen";
import { db } from "@/lib/db";
import { resolveToken } from "@/lib/access";
import { logEvent } from "@/lib/flow";

async function ctx(token: string, opts: { helper?: boolean } = {}) {
  const found = await resolveToken(token);
  if (!found) throw new Error("이 링크는 더 이상 쓸 수 없습니다.");
  // DEC-008: no family links. Any old one can do nothing.
  if (found.participant.role !== "subject" && !opts.helper) throw new Error("이 링크로는 할 수 없는 일입니다.");
  return found;
}

// --- Stage 6: video scenario ---------------------------------------------------

const SCENARIO_REVISIONS = 2;

async function readingScenario(projectId: string) {
  const sc = await currentScenario(projectId);
  if (!sc || sc.status !== "customer_review") throw new Error("지금은 시나리오를 고칠 수 없습니다.");
  return sc;
}

export async function addSceneComment(token: string, sceneId: string | null, formData: FormData) {
  const { project } = await ctx(token);
  const sc = await readingScenario(project.id);
  const text = String(formData.get("text") ?? "").trim().slice(0, 2000);
  if (!text) return;
  if (sceneId && !sc.scenes.some((s) => s.id === sceneId)) return;
  await db.scenarioComment.create({ data: { scenarioId: sc.id, sceneId, text } });
  await logEvent(project.id, "scene_comment");
  refresh();
}

export async function removeSceneComment(token: string, commentId: string) {
  const { project } = await ctx(token);
  const sc = await readingScenario(project.id);
  await db.scenarioComment.deleteMany({ where: { id: commentId, scenarioId: sc.id, status: "new" } });
  refresh();
}

/** Wording fixes are rewritten automatically (that scene only); the rest goes to Tim. */
export async function sendSceneComments(token: string) {
  const { project } = await ctx(token);
  const sc = await readingScenario(project.id);
  const count = await db.scenarioComment.count({ where: { scenarioId: sc.id, status: "new" } });
  if (!count) return;
  const used = await db.event.count({ where: { projectId: project.id, type: "scenario_revision_sent" } });
  if (used >= SCENARIO_REVISIONS) {
    await db.scenarioComment.updateMany({ where: { scenarioId: sc.id, status: "new" }, data: { status: "to_tim" } });
    await db.scenario.update({ where: { id: sc.id }, data: { status: "tim_review" } });
    await db.project.update({ where: { id: project.id }, data: { status: "scenario_revision_tim" } });
    await logEvent(project.id, "scenario_revision_over_limit");
  } else {
    await db.scenario.update({ where: { id: sc.id }, data: { status: "revising" } });
    await db.project.update({ where: { id: project.id }, data: { status: "scenario_revising" } });
    await logEvent(project.id, "scenario_revision_sent", { comments: count });
    after(() => reviseScenario(project.id, sc.id));
  }
  refresh();
}

/** "이대로 좋아요": the scenario is fixed. Next (stage 7): deciding with the customer how each scene is shown. */
export async function approveScenario(token: string) {
  const { project } = await ctx(token);
  const sc = await readingScenario(project.id);
  const pending = await db.scenarioComment.count({ where: { scenarioId: sc.id, status: "new" } });
  if (pending) throw new Error("보내지 않은 의견이 있어요. 보내거나 지워 주세요.");
  await db.$transaction([
    db.scenario.update({ where: { id: sc.id }, data: { status: "approved", approvedAt: new Date() } }),
    db.project.update({ where: { id: project.id }, data: { stage: 7, status: "scene_preparing" } }),
  ]);
  await logEvent(project.id, "scenario_approved", { version: sc.version });
  after(() => prepareScenePlan(project.id));
  refresh();
}

// --- Stage 7: how each scene is shown ------------------------------------------

async function planningScene(projectId: string, sceneId: string) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (p.status !== "scene_planning") throw new Error("지금은 바꿀 수 없습니다.");
  const scene = await db.scene.findFirst({ where: { id: sceneId, scenario: { projectId, status: "approved" } } });
  if (!scene) throw new Error("장면을 찾을 수 없습니다.");
  return scene;
}

export async function setNarrationVoice(token: string, voice: string) {
  const { project } = await ctx(token);
  if (!(voice in VOICE_LABEL)) return;
  const p = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  if (p.status !== "scene_planning") return;
  await db.project.update({ where: { id: project.id }, data: { narrationVoice: voice } });
  await logEvent(project.id, "narration_voice", { voice });
  refresh();
}

export async function chooseScene(token: string, sceneId: string, choice: string) {
  const { project } = await ctx(token);
  const scene = await planningScene(project.id, sceneId);
  if (!(CHOICES as readonly string[]).includes(choice)) return;
  await db.scene.update({ where: { id: scene.id }, data: { choice: choice as Choice } });
  await logEvent(project.id, "scene_choice", { sceneId, choice });
  refresh();
}

export async function setAiRefConsent(token: string, value: boolean) {
  const { project, participant } = await ctx(token);
  const p = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  if (p.status !== "scene_planning") return;
  await db.project.update({ where: { id: project.id }, data: { aiRefConsent: value } });
  await db.consent.create({
    data: { participantId: participant.id, kind: "ai_reference_photos", value, docVersion: "2026-11-27" },
  });
  refresh();
}

/** "이렇게 정할게요": Tim checks the plan and the payment, then stage 8 (collecting) opens. */
export async function confirmScenePlan(token: string) {
  const { project } = await ctx(token);
  const p = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  if (p.status !== "scene_planning") return;
  const issues = await planIssues(project.id);
  if (issues.length) throw new Error(issues[0]);
  await db.project.update({ where: { id: project.id }, data: { status: "scene_plan_tim" } });
  await logEvent(project.id, "scene_plan_confirmed");
  refresh();
}

// --- Stage 8: collecting ---------------------------------------------------------

async function reviewAsset(projectId: string, assetId: string) {
  const a = await db.sceneAsset.findFirst({
    where: { id: assetId, status: "review", scene: { scenario: { projectId, status: "approved" } } },
  });
  if (!a) throw new Error("이미 답하신 그림입니다.");
  return a;
}

/** The customer likes the AI picture. */
export async function approveAsset(token: string, assetId: string) {
  const { project } = await ctx(token);
  const a = await reviewAsset(project.id, assetId);
  await db.sceneAsset.update({ where: { id: a.id }, data: { status: "ok" } });
  await logEvent(project.id, "asset_ok", { sceneId: a.sceneId });
  await maybeReady(project.id);
  refresh();
}

/** "다시 만들어 주세요" — at most twice per scene, then Tim decides (DEC-007 4). */
export async function redoAsset(token: string, assetId: string, formData: FormData) {
  const { project } = await ctx(token);
  const a = await reviewAsset(project.id, assetId);
  const note = String(formData.get("note") ?? "").trim().slice(0, 1000) || null;
  await db.sceneAsset.update({ where: { id: a.id }, data: { status: "redo", note } });
  const redos = await db.sceneAsset.count({ where: { sceneId: a.sceneId, kind: "visual", status: "redo" } });
  const p = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  // DEC-043: a 7-step story fixes past the free ones (charged by the caller); older stories stop at MAX_AI_REDOS
  const limit = p.steps7 ? MAX_PICTURE_FIXES : MAX_AI_REDOS;
  await logEvent(project.id, redos > limit ? "asset_redo_over_limit" : "asset_redo", { sceneId: a.sceneId, redos });
  // DEC-009: make it again on the RTX 5090 ComfyUI, with the customer's words in the prompt.
  if (redos <= limit && p.aiProvider === "comfyui" && a.source === "ai") {
    const scene = await db.scene.findUniqueOrThrow({ where: { id: a.sceneId } });
    const prompt = note ? await revisePrompt(scene.aiPrompt ?? scene.visual, note, p.making === "v4", project.id) : (scene.aiPrompt ?? scene.visual);
    await db.scene.update({ where: { id: scene.id }, data: { aiPrompt: prompt } });
    // Tim 2026-12-07: a Pixabay background is looked for again on Pixabay (with the words); a drawn picture is drawn again
    if (await queueScene(scene.id, prompt, { stock: a.tool === "Pixabay", words: note, fix: true })) after(() => runAiJobs(project.id));
  }
  refresh();
}

export async function commentVideo(token: string, formData: FormData) {
  const { project } = await ctx(token);
  const p = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  if (p.status !== "video_customer_review") return;
  const text = String(formData.get("text") ?? "").trim().slice(0, 2000);
  if (!text) return;
  await db.project.update({ where: { id: project.id }, data: { status: "video_comment", videoComment: text } });
  await logEvent(project.id, "video_comment");
  refresh();
}
