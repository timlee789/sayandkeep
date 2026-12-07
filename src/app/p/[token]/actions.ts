"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { NOT_SURE, openCount, runCheck } from "@/lib/check";
import { currentDraft, reviseDraft } from "@/lib/draft";
import { currentScenario, generateScenario, reviseScenario, wantsVideo } from "@/lib/scenario";
import { CHOICES, planIssues, prepareScenePlan, VOICE_LABEL, type Choice } from "@/lib/scenePlan";
import { MAX_AI_REDOS, maybeReady } from "@/lib/collect";
import { MAX_PICTURE_FIXES } from "@/lib/extras";
import { queueScene, revisePrompt, runAiJobs } from "@/lib/aiGen";
import { currentPlan, generatePlan, validPlanItem } from "@/lib/plan";
import { db } from "@/lib/db";
import { resolveToken } from "@/lib/access";
import { afterTelling, answerScopeAsk, logEvent, raiseScopeAsk } from "@/lib/flow";
import { DEFAULT_CARDS } from "@/lib/scope";

const CONSENT_VERSION = "2026-11-27";

async function ctx(token: string, opts: { helper?: boolean } = {}) {
  const found = await resolveToken(token);
  if (!found) throw new Error("이 링크는 더 이상 쓸 수 없습니다.");
  // DEC-008: no family links. Any old one can do nothing.
  if (found.participant.role !== "subject" && !opts.helper) throw new Error("이 링크로는 할 수 없는 일입니다.");
  return found;
}

export async function giveConsent(token: string) {
  const { participant, project } = await ctx(token);
  await db.consent.createMany({
    data: ["recording", "ai_processing"].map((kind) => ({
      participantId: participant.id,
      kind,
      value: true,
      docVersion: CONSENT_VERSION,
    })),
  });
  await logEvent(project.id, "consent", { participantId: participant.id });
  refresh();
}

export async function tell(token: string, formData: FormData) {
  const { participant, project } = await ctx(token);
  const text = String(formData.get("text") ?? "").trim();
  if (!text) return;
  const planItemId = await validPlanItem(project.id, formData.get("planItemId"));
  const telling = await db.telling.create({
    data: { projectId: project.id, participantId: participant.id, kind: "text", text, planItemId },
  });
  await logEvent(project.id, "telling", { tellingId: telling.id, kind: "text" });
  await afterTelling(project.id, telling.id, true);
  refresh();
}

export async function answerScope(token: string, messageId: string, formData: FormData) {
  const { project } = await ctx(token);
  const choice = String(formData.get("choice") ?? "");
  const value = String(formData.get("value") ?? "");
  if (choice === "yes") await answerScopeAsk(project.id, messageId, { type: "yes" });
  else if (choice === "later") await answerScopeAsk(project.id, messageId, { type: "later" });
  else await answerScopeAsk(project.id, messageId, { type: "value", value: choice || value });
  // During the wrap-up the customer asked us to settle things, so continue to the next item.
  const fresh = await db.project.findUnique({ where: { id: project.id } });
  if (fresh?.status === "scope_review") await raiseScopeAsk(project.id);
  refresh();
}

/** Shown only when the customer says they don't know what to say. */
export async function askCard(token: string) {
  const { project } = await ctx(token);
  const guide = await db.projectGuide.findUnique({ where: { projectId: project.id } });
  const cards = ((guide?.cards as string[] | null) ?? DEFAULT_CARDS).filter(Boolean);
  if (!cards.length) return;
  const shown = await db.guideMessage.count({ where: { projectId: project.id, kind: "card" } });
  await db.guideMessage.create({
    data: { projectId: project.id, kind: "card", text: cards[shown % cards.length] },
  });
  await logEvent(project.id, "help_card");
  refresh();
}

/** "이야기를 다 했어요": settle the remaining scope items, then show the summary. */
export async function wrapUp(token: string) {
  const { project } = await ctx(token);
  await db.scopeItem.updateMany({
    where: { projectId: project.id, confirmed: false },
    data: { deferred: false },
  });
  await db.project.update({ where: { id: project.id }, data: { status: "scope_review" } });
  await raiseScopeAsk(project.id);
  await logEvent(project.id, "wrap_up");
  refresh();
}

export async function backToTelling(token: string) {
  const { project } = await ctx(token);
  await db.project.update({ where: { id: project.id }, data: { status: "telling", stage: 1 } });
  refresh();
}

export async function confirmSummary(token: string) {
  const { project } = await ctx(token);
  await db.project.update({
    where: { id: project.id },
    data: { status: "plan_generating", stage: 2 },
  });
  await logEvent(project.id, "scope_confirmed");
  after(() => generatePlan(project.id));
  refresh();
}

async function reviewPlan(projectId: string) {
  const plan = await currentPlan(projectId);
  if (!plan || plan.status !== "customer_review") throw new Error("지금은 바꿀 수 없습니다.");
  return plan;
}

export async function chooseTitle(token: string, title: string) {
  const { project } = await ctx(token);
  const plan = await reviewPlan(project.id);
  if (!(plan.titles as string[]).includes(title)) return;
  await db.plan.update({ where: { id: plan.id }, data: { chosenTitle: title } });
  refresh();
}

export async function toggleItem(token: string, itemId: string) {
  const { project } = await ctx(token);
  const plan = await reviewPlan(project.id);
  const item = plan.items.find((i) => i.id === itemId);
  if (!item) return;
  await db.planItem.update({ where: { id: item.id }, data: { excluded: !item.excluded } });
  await logEvent(project.id, item.excluded ? "plan_item_included" : "plan_item_excluded", { itemId });
  refresh();
}

export async function moveItem(token: string, itemId: string, dir: -1 | 1) {
  const { project } = await ctx(token);
  const plan = await reviewPlan(project.id);
  const list = [...plan.items].sort((a, b) => a.order - b.order);
  const i = list.findIndex((x) => x.id === itemId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  await db.$transaction(list.map((x, order) => db.planItem.update({ where: { id: x.id }, data: { order } })));
  refresh();
}

/** "방향을 바꾸고 싶어요": a new version from the customer's own words. */
export async function requestPlanChange(token: string, formData: FormData) {
  const { project } = await ctx(token);
  await reviewPlan(project.id);
  const changeRequest = String(formData.get("change") ?? "").trim().slice(0, 1000);
  if (!changeRequest) return;
  await db.project.update({ where: { id: project.id }, data: { status: "plan_generating" } });
  await logEvent(project.id, "plan_change_requested");
  after(() => generatePlan(project.id, { changeRequest }));
  refresh();
}

/** "이 이야기로 시작하기": the plan is fixed and stage 3 opens. */
export async function confirmPlan(token: string) {
  const { project } = await ctx(token);
  const plan = await reviewPlan(project.id);
  const kept = plan.items.filter((i) => !i.excluded).length;
  if (!kept) throw new Error("묶음을 하나 이상 남겨 주세요.");
  await db.$transaction([
    db.plan.update({ where: { id: plan.id }, data: { status: "confirmed" } }),
    db.project.update({ where: { id: project.id }, data: { stage: 3, status: "collecting" } }),
  ]);
  await logEvent(project.id, "plan_confirmed", { version: plan.version });
  refresh();
}

/** "다 들려드렸어요" in stage 3: stage 4 checks what would block making it. */
export async function finishCollecting(token: string) {
  const { project } = await ctx(token);
  if (project.status !== "collecting") return;
  await db.project.update({ where: { id: project.id }, data: { stage: 4, status: "checking" } });
  await logEvent(project.id, "collect_done");
  after(() => runCheck(project.id));
  refresh();
}

async function openFollowUp(projectId: string, id: string) {
  const f = await db.followUp.findFirst({ where: { id, projectId, status: "open" } });
  if (!f) throw new Error("이미 답하신 것입니다.");
  return f;
}

/** When every open request is answered, check again in the background. */
async function maybeNextRound(projectId: string) {
  if (await openCount(projectId)) return;
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (p.status !== "followup") return;
  await db.project.update({ where: { id: projectId }, data: { status: "checking" } });
  after(() => runCheck(projectId));
}

/** Answer one stage-4 request: a quick choice, a few typed words, or "잘 모르겠어요". */
export async function answerFollowUp(token: string, id: string, formData: FormData) {
  const { project } = await ctx(token);
  const f = await openFollowUp(project.id, id);
  const choice = String(formData.get("choice") ?? "").trim();
  const typed = String(formData.get("text") ?? "").trim().slice(0, 2000);
  const answer = choice || typed;
  if (!answer) return;
  const done = (status = "answered") =>
    db.followUp.update({ where: { id: f.id }, data: { status, answer, answeredAt: new Date() } });

  if (answer === NOT_SURE) {
    await done("skipped");
    // Claude's and Tim's questions are not asked twice: Tim decides what to write instead.
    // (Rule-based ones, like the scope, are asked once more by the next check.)
    if (f.source !== "code") {
      await db.followUp.create({
        data: {
          projectId: f.projectId,
          round: f.round,
          key: f.key,
          kind: f.kind,
          source: f.source,
          text: f.text,
          choices: f.choices as string[],
          scopeKey: f.scopeKey,
          planItemId: f.planItemId,
          showingIds: f.showingIds as string[],
          tellingId: f.tellingId,
          status: "exception",
          answer: "고객이 모른다고 함",
        },
      });
    }
  } else if (f.kind === "scope" && f.scopeKey) {
    const where = { projectId_key: { projectId: project.id, key: f.scopeKey } };
    if (answer === "네, 맞아요") {
      await db.scopeItem.update({ where, data: { confirmed: true, deferred: false } });
    } else {
      await db.scopeItem.upsert({
        where,
        create: { projectId: project.id, key: f.scopeKey, value: answer, source: "answered", confirmed: true },
        update: { value: answer, source: "answered", confirmed: true, deferred: false },
      });
    }
    await done();
  } else if (f.kind === "sensitive") {
    // "빼 주세요" leaves out only the sensitive part: the writer is told, and the check looks for its words.
    await done();
  } else if (f.kind === "thin" && f.planItemId) {
    await done();
    if (answer === "이번에는 뺄게요") {
      await db.planItem.update({ where: { id: f.planItemId }, data: { excluded: true } });
    } else {
      // "더 들려줄게요": back to that group in stage 3. "다 들려드렸어요" checks again.
      await db.followUp.updateMany({
        where: { projectId: project.id, status: "open" },
        data: { status: "withdrawn", answer: "(이야기를 더 하러 감 — 다음 점검에서 다시)", answeredAt: new Date() },
      });
      await db.project.update({ where: { id: project.id }, data: { stage: 3, status: "collecting" } });
      await logEvent(project.id, "followup_answer", { kind: f.kind, more: true });
      redirect(`/p/${token}?g=${f.planItemId}`);
    }
  } else if (f.kind === "photo_note" && f.showingIds) {
    const [showingId] = f.showingIds as string[];
    const s = showingId ? await db.showing.findFirst({ where: { id: showingId, projectId: project.id } }) : null;
    if (s) await db.showing.update({ where: { id: s.id }, data: { note: s.note ? `${s.note}\n${answer}` : answer } });
    await done();
  } else {
    await done();
  }
  await logEvent(project.id, "followup_answer", { kind: f.kind });
  await maybeNextRound(project.id);
  refresh();
}

/** One photo in the usage request: family only, anyone, or leave it out. */
export async function setShowingUse(token: string, id: string, showingId: string, use: "family" | "public" | "no") {
  const { project } = await ctx(token);
  const f = await openFollowUp(project.id, id);
  const ids = (f.showingIds as string[]) ?? [];
  if (!ids.includes(showingId)) return;
  await db.showing.update({
    where: { id: showingId },
    data: { familyOk: use !== "no", publicOk: use === "public" },
  });
  const left = await db.showing.count({ where: { id: { in: ids }, familyOk: null } });
  if (!left) {
    await db.followUp.update({
      where: { id: f.id },
      data: { status: "answered", answer: "사진마다 정함", answeredAt: new Date() },
    });
    await logEvent(project.id, "followup_answer", { kind: "usage" });
    await maybeNextRound(project.id);
  }
  refresh();
}

// --- Stage 6: read the draft, leave comments, approve -----------------------

async function readingDraft(projectId: string) {
  const draft = await currentDraft(projectId);
  if (!draft || draft.status !== "customer_review") throw new Error("지금은 초안을 고칠 수 없습니다.");
  return draft;
}

/** "여기 고칠 곳이 있어요": a comment on one paragraph (or the whole draft). Saved right away. */
export async function addDraftComment(token: string, paragraphId: string | null, formData: FormData) {
  const { project } = await ctx(token);
  const draft = await readingDraft(project.id);
  const text = String(formData.get("text") ?? "").trim().slice(0, 2000);
  if (!text) return;
  if (paragraphId && !draft.paragraphs.some((p) => p.id === paragraphId)) return;
  await db.draftComment.create({ data: { draftId: draft.id, paragraphId, text } });
  await logEvent(project.id, "draft_comment");
  refresh();
}

export async function removeDraftComment(token: string, commentId: string) {
  const { project } = await ctx(token);
  const draft = await readingDraft(project.id);
  await db.draftComment.deleteMany({ where: { id: commentId, draftId: draft.id, status: "new" } });
  refresh();
}

/** "고친 곳을 보내기": wording is rewritten automatically; new stories and direction go to Tim. */
export async function sendDraftComments(token: string) {
  const { project } = await ctx(token);
  const draft = await readingDraft(project.id);
  const count = await db.draftComment.count({ where: { draftId: draft.id, status: "new" } });
  if (!count) return;
  const p = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  if (p.revisionsLeft <= 0) {
    // Past the agreed number of revisions: Tim decides.
    await db.draftComment.updateMany({ where: { draftId: draft.id, status: "new" }, data: { status: "to_tim" } });
    await db.draft.update({ where: { id: draft.id }, data: { status: "tim_review" } });
    await db.project.update({ where: { id: project.id }, data: { status: "revision_tim" } });
    await logEvent(project.id, "revision_over_limit");
  } else {
    await db.draft.update({ where: { id: draft.id }, data: { status: "revising" } });
    await db.project.update({
      where: { id: project.id },
      data: { status: "revising", revisionsLeft: { decrement: 1 } },
    });
    await logEvent(project.id, "revision_sent", { comments: count });
    after(() => reviseDraft(project.id, draft.id));
  }
  refresh();
}

/** "이대로 좋아요": the draft is fixed and can no longer be changed. */
export async function approveDraft(token: string) {
  const { project } = await ctx(token);
  const draft = await readingDraft(project.id);
  const pending = await db.draftComment.count({ where: { draftId: draft.id, status: "new" } });
  if (pending) throw new Error("보내지 않은 의견이 있어요. 보내거나 지워 주세요.");
  await db.$transaction([
    db.draft.update({ where: { id: draft.id }, data: { status: "approved", approvedAt: new Date() } }),
    db.project.update({ where: { id: project.id }, data: { stage: 5, status: "approved" } }),
  ]);
  await logEvent(project.id, "draft_approved", { version: draft.version });
  // DEC-007: when a video is wanted, the story text goes on to the video scenario (stage 6).
  if (await wantsVideo(project.id)) {
    await db.project.update({ where: { id: project.id }, data: { stage: 6, status: "scenario_generating" } });
    after(() => generateScenario(project.id));
  }
  refresh();
}

/** After approval: "어떠셨어요?" — three short, optional answers. */
export async function sendFeedback(token: string, formData: FormData) {
  const { project } = await ctx(token);
  if (project.status !== "approved" && project.status !== "assets_ready") return;
  const ease = Number(formData.get("ease"));
  const text = (k: string) => String(formData.get(k) ?? "").trim().slice(0, 1000) || null;
  await db.feedback.create({
    data: {
      projectId: project.id,
      ease: ease >= 1 && ease <= 3 ? ease : null,
      hardest: text("hardest"),
      note: text("note"),
    },
  });
  await logEvent(project.id, "feedback");
  refresh();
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


// --- After stage 8: the automatically edited video (DEC-008) -----------------------

export async function approveVideo(token: string) {
  const { project } = await ctx(token);
  const p = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  if (p.status !== "video_customer_review") return;
  await db.project.update({ where: { id: project.id }, data: { status: "video_approved" } });
  await logEvent(project.id, "video_approved");
  const { deleteCustomerPhotos } = await import("@/lib/photoGone");
  after(() => deleteCustomerPhotos(project.id, "video_approved"));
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
