"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { after } from "next/server";
import { generatePlan } from "@/lib/plan";
import { db } from "@/lib/db";
import { ADMIN_COOKIE, adminCookieValue, isAdmin } from "@/lib/access";
import { hashToken, newToken, safeEqual } from "@/lib/tokens";
import { SCOPE_KEYS, type ScopePrompts } from "@/lib/scope";
import { transcribeTelling } from "@/lib/transcribe";
import { confirmedPlan, runCheck } from "@/lib/check";
import { currentDraft, generateDraft, recheckDraft } from "@/lib/draft";
import { currentScenario, generateScenario, METHODS, recheckScenario } from "@/lib/scenario";
import { CHOICES, prepareScenePlan, withGuard } from "@/lib/scenePlan";
import { addAsset, exportPackage, maybeReady } from "@/lib/collect";
import { onVercel } from "@/lib/where";
import { markTextSent, PICTURE_HOURS, textBody, textLinkPath } from "@/lib/texts";
import { renderAutoVideo } from "@/lib/autoEdit";
import { queueAllAiScenes, queueScene, revisePrompt, runAiJobs } from "@/lib/aiGen";
import { allowedMime, saveFile } from "@/lib/storage";
import { logEvent } from "@/lib/flow";

async function requireAdmin() {
  if (!(await isAdmin())) redirect("/admin/login");
}

export async function login(_prev: string | null, formData: FormData): Promise<string | null> {
  const password = String(formData.get("password") ?? "");
  const expected = process.env.ADMIN_PASSWORD ?? "";
  if (!expected || !safeEqual(password, expected)) return "비밀번호가 맞지 않습니다.";
  (await cookies()).set(ADMIN_COOKIE, adminCookieValue(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
  // Back to where the login started (only our own pages).
  const next = String(formData.get("next") ?? "");
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/admin");
}

export async function logout() {
  (await cookies()).delete(ADMIN_COOKIE);
  redirect("/admin/login");
}

function readGuideForm(formData: FormData) {
  const scopePrompts = Object.fromEntries(
    SCOPE_KEYS.map((key) => [
      key,
      {
        ask: String(formData.get(`ask_${key}`) ?? "").trim(),
        confirm: String(formData.get(`confirm_${key}`) ?? "").trim(),
      },
    ]),
  ) as ScopePrompts;
  for (const key of SCOPE_KEYS) {
    // The five scope items can be reworded but never removed (design v2 §3).
    if (!scopePrompts[key].ask || !scopePrompts[key].confirm) {
      throw new Error("범위 확인 문장 다섯 개는 비워 둘 수 없습니다.");
    }
  }
  return {
    opening: String(formData.get("opening") ?? "").trim(),
    scopePrompts,
    cards: String(formData.get("cards") ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean),
    groupingHint: String(formData.get("groupingHint") ?? "").trim(),
    tone: String(formData.get("tone") ?? "").trim(),
    showHint: String(formData.get("showHint") ?? "").trim(),
  };
}

export type CreateResult = { link?: string; code?: string; error?: string } | null;

export async function createProject(_prev: CreateResult, formData: FormData): Promise<CreateResult> {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const templateId = String(formData.get("templateId") ?? "");
  if (!name) return { error: "이름(또는 부를 호칭)을 적어 주세요." };
  const template = await db.guideTemplate.findUnique({ where: { id: templateId } });
  if (!template) return { error: "이야기 안내 틀을 골라 주세요." };

  const count = await db.project.count();
  const code = `C${String(count + 1).padStart(2, "0")}`;
  const token = newToken();
  const project = await db.project.create({
    data: {
      code,
      participants: {
        create: { role: "subject", name, links: { create: { tokenHash: hashToken(token) } } },
      },
      guide: {
        create: {
          templateId: template.id,
          templateVersion: template.version,
          opening: template.opening,
          scopePrompts: template.scopePrompts as object,
          cards: template.cards as object,
          groupingHint: template.groupingHint,
          tone: template.tone,
          showHint: template.showHint,
        },
      },
      events: { create: { type: "created", detail: { template: template.name, v: template.version } } },
    },
  });
  refresh();
  return { link: `/p/${token}`, code: project.code };
}

/** Tim 2026-12-15 (AI 운영실): is this account a customer, or a test that the morning report must not count? */
export async function setTestAccount(id: string, isTest: boolean) {
  await requireAdmin();
  await db.account.update({ where: { id }, data: { isTest } });
  refresh();
}

/** Tim 2026-12-12: bring back a story the customer took off 내 영상 ([지우기]). */
export async function unhideProject(projectId: string) {
  await requireAdmin();
  const { unhideStory } = await import("@/lib/customer");
  if (!(await unhideStory(projectId))) throw new Error("지운 이야기는 되살릴 수 없어요.");
  refresh();
}

/** Issue a fresh link and switch off the old ones (the old token cannot be shown again). */
export async function reissueLink(participantId: string): Promise<string> {
  await requireAdmin();
  const token = newToken();
  await db.accessLink.updateMany({
    where: { participantId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await db.accessLink.create({ data: { participantId, tokenHash: hashToken(token) } });
  return `/p/${token}`;
}

/**
 * Tim opens the customer screen himself. Adds a short-lived extra link and
 * does NOT switch off the customer's own link.
 */
export async function openAsCustomer(participantId: string): Promise<string> {
  await requireAdmin();
  const token = newToken();
  const participant = await db.participant.findUniqueOrThrow({ where: { id: participantId } });
  await db.accessLink.create({
    data: {
      participantId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000),
    },
  });
  await db.event.create({ data: { projectId: participant.projectId, type: "admin_opened_customer_view" } });
  return `/p/${token}`;
}

export async function saveProjectGuide(projectId: string, formData: FormData) {
  await requireAdmin();
  const data = readGuideForm(formData);
  await db.projectGuide.update({ where: { projectId }, data });
  await db.event.create({ data: { projectId, type: "guide_edited" } });
  refresh();
}

export async function setGates(projectId: string, formData: FormData) {
  await requireAdmin();
  await db.project.update({
    where: { id: projectId },
    data: {
      gatePlan: formData.get("gatePlan") === "on",
      gateDraft: formData.get("gateDraft") === "on",
      gateScenario: formData.get("gateScenario") === "on",
      gatePictures: formData.get("gatePictures") === "on",
      targetSec: Math.min(1800, Math.max(30, Math.round(Number(formData.get("targetSec")) || 180))),
    },
  });
  refresh();
}

// Tim 2026-12-12: Tim looks at the scene pictures before the customer (status pictures_tim_review) ----------

/**
 * Tim redraws one scene picture, with a few words on what is wrong (or none: the same sentence, a new draw).
 * Marked tim_redo: not the customer's fix (not counted, not charged).
 */
export async function timRedoPicture(projectId: string, assetId: string, formData: FormData) {
  await requireAdmin();
  const { TIM_REDO } = await import("@/lib/pictures");
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (p.status !== "pictures_tim_review") return refresh();
  const a = await db.sceneAsset.findFirst({
    where: { id: assetId, kind: "visual", source: "ai", status: { in: ["review", TIM_REDO] }, scene: { scenario: { projectId, status: "approved" } } },
  });
  if (!a) return refresh();
  const note = String(formData.get("note") ?? "").trim().slice(0, 1000) || null;
  const scene = await db.scene.findUniqueOrThrow({ where: { id: a.sceneId } });
  const prompt = note ? await revisePrompt(scene.aiPrompt ?? scene.visual, note, p.making === "v4", projectId) : (scene.aiPrompt ?? scene.visual);
  await db.sceneAsset.update({ where: { id: a.id }, data: { status: TIM_REDO, note } });
  await db.scene.update({ where: { id: scene.id }, data: { aiPrompt: prompt } });
  await logEvent(projectId, "picture_tim_redo", { sceneId: scene.id, note });
  if (await queueScene(scene.id, prompt, { stock: a.tool === "Pixabay", words: note })) after(() => runAiJobs(projectId));
  refresh();
}

/** [모두 좋아요 → 고객에게 보내기]: the customer gets "그림이 나왔어요" and their hours start. */
export async function sendPicturesToCustomerAdmin(projectId: string): Promise<string | null> {
  await requireAdmin();
  const { sendPicturesToCustomer } = await import("@/lib/pictures");
  const err = await sendPicturesToCustomer(projectId);
  if (!err) refresh();
  return err;
}

/** Saving a template makes a new version. Projects already started keep their own copy. */
export async function saveTemplate(templateId: string | null, formData: FormData) {
  await requireAdmin();
  const data = readGuideForm(formData);
  const name = String(formData.get("name") ?? "").trim() || "이름 없는 틀";
  if (templateId) {
    const old = await db.guideTemplate.findUniqueOrThrow({ where: { id: templateId } });
    await db.$transaction([
      db.guideTemplate.update({ where: { id: old.id }, data: { status: "archived" } }),
      db.guideTemplate.create({
        data: { ...data, name, caseType: old.caseType, lang: old.lang, version: old.version + 1 },
      }),
    ]);
  } else {
    const caseType =
      String(formData.get("caseType") ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "") ||
      `case-${Date.now()}`;
    await db.guideTemplate.create({ data: { ...data, name, caseType } });
  }
  redirect("/admin/templates");
}

/** Tim corrects a transcript by hand. The voice file is never changed. */
export async function saveTranscript(tellingId: string, formData: FormData) {
  await requireAdmin();
  const text = String(formData.get("text") ?? "").trim();
  const telling = await db.telling.update({
    where: { id: tellingId },
    data: { text: text || null, transcribed: Boolean(text), sttProvider: text ? "tim" : null },
  });
  await db.event.create({ data: { projectId: telling.projectId, type: "transcript_edited", detail: { tellingId } } });
  refresh();
}

/** Run speech-to-text again (e.g. after a key was added or the service failed). */
export async function retryTranscript(tellingId: string) {
  await requireAdmin();
  await transcribeTelling(tellingId);
  refresh();
}

const lines = (v: FormDataEntryValue | null) =>
  String(v ?? "")
    .split("\n")
    .map((l) => l.replace(/\?/g, "").trim())
    .filter(Boolean);

/** Tim edits the plan in place (titles, groups, order, take out). */
export async function savePlan(planId: string, formData: FormData) {
  await requireAdmin();
  const plan = await db.plan.findUniqueOrThrow({ where: { id: planId }, include: { items: true } });
  const titles = lines(formData.get("titles")).slice(0, 5);
  const ops = plan.items.map((item) => {
    const p = `item_${item.id}_`;
    return db.planItem.update({
      where: { id: item.id },
      data: {
        title: String(formData.get(p + "title") ?? item.title).trim() || item.title,
        summary: String(formData.get(p + "summary") ?? "").trim(),
        moreToHear: lines(formData.get(p + "more")).slice(0, 3),
        niceToShow: lines(formData.get(p + "show")).slice(0, 3),
        order: Number(formData.get(p + "order") ?? item.order),
        excluded: formData.get(p + "excluded") === "on",
      },
    });
  });
  const newTitle = String(formData.get("new_title") ?? "").trim();
  await db.$transaction([
    db.plan.update({
      where: { id: planId },
      data: {
        titles,
        chosenTitle: titles.includes(plan.chosenTitle ?? "") ? plan.chosenTitle : (titles[0] ?? null),
        oneLine: String(formData.get("oneLine") ?? "").trim(),
        audience: String(formData.get("audience") ?? "").trim(),
        form: String(formData.get("form") ?? "").trim(),
      },
    }),
    ...ops,
    ...(newTitle
      ? [
          db.planItem.create({
            data: {
              planId,
              order: plan.items.length,
              title: newTitle,
              moreToHear: [],
              niceToShow: [],
              sourceTellings: [],
              sourceShowings: [],
            },
          }),
        ]
      : []),
    db.event.create({ data: { projectId: plan.projectId, type: "plan_edited", detail: { version: plan.version } } }),
  ]);
  refresh();
}

/** Tim sends the checked plan to the customer. */
export async function sendPlanToCustomer(planId: string) {
  await requireAdmin();
  const plan = await db.plan.findUniqueOrThrow({ where: { id: planId } });
  await db.$transaction([
    db.plan.update({ where: { id: planId }, data: { status: "customer_review" } }),
    db.project.update({ where: { id: plan.projectId }, data: { status: "plan_customer_review" } }),
    db.event.create({ data: { projectId: plan.projectId, type: "plan_sent", detail: { version: plan.version } } }),
  ]);
  refresh();
}

/** Ask the AI for a new version, optionally with Tim's instruction. */
export async function regeneratePlan(projectId: string, formData: FormData) {
  await requireAdmin();
  const timNote = String(formData.get("timNote") ?? "").trim() || undefined;
  await db.project.update({ where: { id: projectId }, data: { stage: 2, status: "plan_generating" } });
  after(() => generatePlan(projectId, { timNote }));
  await db.event.create({ data: { projectId, type: "plan_regenerated_by_tim" } });
  refresh();
}

/** Stage 4: check now (again). Only once a plan is confirmed. */
export async function recheck(projectId: string) {
  await requireAdmin();
  if (!(await confirmedPlan(projectId))) return;
  const open = await db.followUp.count({ where: { projectId, status: "open" } });
  if (open) return;
  await db.project.update({ where: { id: projectId }, data: { stage: 4, status: "checking" } });
  await db.event.create({ data: { projectId, type: "recheck_by_tim" } });
  after(() => runCheck(projectId));
  refresh();
}

/** Tim takes a request off the list: it is never asked again. */
export async function dismissFollowUp(projectId: string, id: string) {
  await requireAdmin();
  const f = await db.followUp.findFirst({ where: { id, projectId, status: { in: ["open", "exception"] } } });
  if (!f) return;
  await db.followUp.update({ where: { id: f.id }, data: { status: "dismissed", answeredAt: new Date() } });
  await db.event.create({ data: { projectId, type: "followup_dismissed", detail: { key: f.key } } });
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const open = await db.followUp.count({ where: { projectId, status: "open" } });
  if (p.status === "followup" && !open) {
    await db.project.update({ where: { id: projectId }, data: { status: "checking" } });
    after(() => runCheck(projectId));
  }
  refresh();
}

/** Tim writes a request himself (shown to the customer right away). */
export async function addFollowUp(projectId: string, formData: FormData) {
  await requireAdmin();
  const text = String(formData.get("text") ?? "").trim().slice(0, 500);
  if (!text) return;
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (project.stage < 4) return; // stage 3 is still the customer's free telling
  const choices = String(formData.get("choices") ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean)
    .slice(0, 4);
  const last = await db.followUp.findFirst({ where: { projectId }, orderBy: { round: "desc" } });
  await db.followUp.create({
    data: {
      projectId,
      round: last?.round ?? 1,
      key: `tim:${Date.now()}`,
      kind: "tim",
      source: "tim",
      text,
      choices,
      showingIds: [],
      status: "open",
    },
  });
  await db.project.update({ where: { id: projectId }, data: { stage: 4, status: "followup" } });
  await db.event.create({ data: { projectId, type: "followup_added_by_tim" } });
  refresh();
}

/** Home page test entry: a new story from the default guide, opened in this tab. */
export async function startTestStory(formData: FormData) {
  await requireAdmin();
  const template = await db.guideTemplate.findFirst({
    where: { status: "active" },
    orderBy: [{ caseType: "asc" }, { version: "desc" }],
  });
  if (!template) throw new Error("이야기 안내 틀이 없습니다. npm run seed 를 먼저 실행하세요.");
  const fd = new FormData();
  fd.set("name", String(formData.get("name") ?? "").trim() || "시험 고객");
  fd.set("templateId", template.id);
  const result = await createProject(null, fd);
  if (!result?.link) throw new Error(result?.error ?? "만들지 못했습니다.");
  redirect(result.link);
}

/** Home page test entry: open an existing story as the customer, in this tab. */
export async function openStoryHere(participantId: string) {
  const path = await openAsCustomer(participantId);
  redirect(path);
}

// --- Stage 5–6: drafts -------------------------------------------------------

/** Write (or rewrite) the draft with AI. Tim may add an instruction. */
export async function writeDraft(projectId: string, formData: FormData) {
  await requireAdmin();
  if (!(await confirmedPlan(projectId))) return;
  const open = await db.followUp.count({ where: { projectId, status: "open" } });
  if (open) return;
  const timNote = String(formData.get("timNote") ?? "").trim() || undefined;
  await db.project.update({ where: { id: projectId }, data: { stage: 5, status: "draft_generating" } });
  await db.event.create({ data: { projectId, type: "draft_requested_by_tim" } });
  after(() => generateDraft(projectId, { timNote }));
  refresh();
}

export async function saveDraftParagraph(projectId: string, paragraphId: string, formData: FormData) {
  await requireAdmin();
  const text = String(formData.get("text") ?? "").trim();
  if (!text) return;
  const p = await db.draftParagraph.findFirst({
    where: { id: paragraphId, draft: { projectId, status: "tim_review" } },
  });
  if (!p) return;
  await db.draftParagraph.update({ where: { id: p.id }, data: { text, editedByTim: true, changed: true } });
  await db.event.create({ data: { projectId, type: "draft_edited_by_tim" } });
  await recheckDraft(projectId, p.draftId);
  refresh();
}

/** Tim sends the draft (or the revised draft) to the customer. */
export async function sendDraftToCustomer(projectId: string) {
  await requireAdmin();
  const draft = await currentDraft(projectId);
  if (!draft || draft.status !== "tim_review") return;
  await db.$transaction([
    db.draft.update({ where: { id: draft.id }, data: { status: "customer_review" } }),
    db.draftComment.updateMany({ where: { draft: { projectId }, status: "to_tim" }, data: { status: "done" } }),
    db.project.update({ where: { id: projectId }, data: { stage: 5, status: "draft_customer_review" } }),
    db.event.create({ data: { projectId, type: "draft_sent", detail: { version: draft.version } } }),
  ]);
  refresh();
}

/** The customer wants to add new stories: reopen stage 3 (the plan stays). */
export async function reopenCollecting(projectId: string) {
  await requireAdmin();
  const draft = await currentDraft(projectId);
  if (draft && draft.status !== "approved") {
    await db.draft.update({ where: { id: draft.id }, data: { status: "superseded" } });
  }
  await db.draftComment.updateMany({ where: { draft: { projectId }, status: "to_tim" }, data: { status: "done" } });
  await db.project.update({ where: { id: projectId }, data: { stage: 3, status: "collecting" } });
  await db.event.create({ data: { projectId, type: "reopened_collecting" } });
  refresh();
}

/** Pilot numbers: Tim's minutes, facts the draft got wrong, a note. */
export async function savePilot(projectId: string, formData: FormData) {
  await requireAdmin();
  const num = (k: string) => {
    const v = String(formData.get(k) ?? "").trim();
    return v === "" ? null : Math.max(0, Math.round(Number(v) || 0));
  };
  await db.project.update({
    where: { id: projectId },
    data: {
      pilot: formData.get("pilot") === "on",
      timMinutes: num("timMinutes") ?? 0,
      factErrors: num("factErrors"),
      pilotNote: String(formData.get("pilotNote") ?? "").slice(0, 2000),
    },
  });
  refresh();
}

// --- Stage 6: video scenario -----------------------------------------------------

export async function writeScenario(projectId: string, formData: FormData) {
  await requireAdmin();
  const approved = await db.draft.findFirst({ where: { projectId, status: "approved" } });
  if (!approved) return;
  const timNote = String(formData.get("timNote") ?? "").trim() || undefined;
  await db.project.update({ where: { id: projectId }, data: { stage: 6, status: "scenario_generating" } });
  await db.event.create({ data: { projectId, type: "scenario_requested_by_tim" } });
  after(() => generateScenario(projectId, { timNote }));
  refresh();
}

export async function saveScene(projectId: string, sceneId: string, formData: FormData) {
  await requireAdmin();
  const scene = await db.scene.findFirst({ where: { id: sceneId, scenario: { projectId, status: "tim_review" } } });
  if (!scene) return;
  const method = String(formData.get("method") ?? scene.method);
  const dur = Number(formData.get("durationSec"));
  const face = String(formData.get("face") ?? scene.face ?? "");
  await db.scene.update({
    where: { id: scene.id },
    data: {
      narration: String(formData.get("narration") ?? scene.narration).trim(),
      visual: String(formData.get("visual") ?? scene.visual).trim() || scene.visual,
      method: (METHODS as readonly string[]).includes(method) ? method : scene.method,
      durationSec: Number.isFinite(dur) && dur > 0 ? Math.round(dur) : scene.durationSec,
      face: ["close", "far", "none"].includes(face) ? face : scene.face,
      editedByTim: true,
      changed: true,
    },
  });
  await db.event.create({ data: { projectId, type: "scenario_edited_by_tim" } });
  await recheckScenario(projectId, scene.scenarioId);
  refresh();
}

export async function sendScenarioToCustomer(projectId: string) {
  await requireAdmin();
  const sc = await currentScenario(projectId);
  if (!sc || sc.status !== "tim_review") return;
  await db.$transaction([
    db.scenario.update({ where: { id: sc.id }, data: { status: "customer_review" } }),
    db.scenarioComment.updateMany({ where: { scenario: { projectId }, status: "to_tim" }, data: { status: "done" } }),
    db.project.update({ where: { id: projectId }, data: { stage: 6, status: "scenario_customer_review" } }),
    db.event.create({ data: { projectId, type: "scenario_sent", detail: { version: sc.version } } }),
  ]);
  refresh();
}

// --- Design v4: T1 (Tim's internal check), the character card -------------------------

/** T1 passed: the scenario is approved without showing it to the customer, and the pictures start (DEC-035). */
export async function approveScenarioV4(projectId: string) {
  await requireAdmin();
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const sc = await currentScenario(projectId);
  if (p.making !== "v4" || !sc || sc.status !== "tim_review") return;
  await db.$transaction([
    db.scenario.update({ where: { id: sc.id }, data: { status: "approved", approvedAt: new Date() } }),
    db.project.update({ where: { id: projectId }, data: { stage: 7, status: "scene_preparing" } }),
    db.event.create({ data: { projectId, type: "scenario_approved_by_tim_v4", detail: { version: sc.version } } }),
  ]);
  const { prepareV4 } = await import("@/lib/makeV4");
  after(() => prepareV4(projectId));
  refresh();
}

/** Tim fixes the character card by hand (T1: "고치는 것은 우리가 하고, 고객에게 묻지 않는다"). */
export async function saveCharacter(projectId: string, formData: FormData) {
  await requireAdmin();
  const card = String(formData.get("character") ?? "").trim().replace(/\s+/g, " ").slice(0, 1200);
  const age = Number(formData.get("age"));
  const hair = String(formData.get("hair") ?? "").trim().slice(0, 200);
  const gender = formData.get("gender") === "woman" ? "woman" : "man";
  await db.project.update({
    where: { id: projectId },
    data: { character: card || null, characterMeta: { age: Number.isFinite(age) && age > 0 ? Math.round(age) : null, gender, hair } },
  });
  await db.event.create({ data: { projectId, type: "character_edited_by_tim" } });
  refresh();
}

/** Ask the AI to write the card again (from the photo or the words). */
export async function rewriteCharacter(projectId: string) {
  await requireAdmin();
  const { writeCharacter } = await import("@/lib/look");
  await writeCharacter(projectId);
  refresh();
}

/** Tim: delete the A5 photo now (every photo is deleted on its own PHOTO_KEEP_DAYS after the handover). */
export async function deleteLookPhotoNow(projectId: string, formData: FormData) {
  await requireAdmin();
  if (formData.get("sure") !== "on") return;
  const { deleteLookPhoto } = await import("@/lib/photoGone");
  const r = await deleteLookPhoto(projectId, "tim");
  if (!r.ok) await db.event.create({ data: { projectId, type: "look_photo_delete_refused", detail: { reason: r.reason } } });
  refresh();
}

// --- Stage 7: scene plan, payment ---------------------------------------------------

export async function saveScenePlan(projectId: string, sceneId: string, formData: FormData) {
  await requireAdmin();
  const scene = await db.scene.findFirst({ where: { id: sceneId, scenario: { projectId, status: "approved" } } });
  if (!scene) return;
  const choice = String(formData.get("choice") ?? "");
  const prompt = String(formData.get("aiPrompt") ?? "").trim();
  const v4 = (await db.project.findUniqueOrThrow({ where: { id: projectId } })).making === "v4";
  await db.scene.update({
    where: { id: scene.id },
    data: {
      choice: (CHOICES as readonly string[]).includes(choice) ? choice : scene.choice,
      shotGuide: String(formData.get("shotGuide") ?? "").trim() || null,
      aiPrompt: prompt ? (v4 ? prompt : withGuard(prompt)) : null,
    },
  });
  await db.event.create({ data: { projectId, type: "scene_plan_edited_by_tim" } });
  refresh();
}

/** Write the shooting guides and AI prompts again (keeps the customer's choices). */
export async function redoScenePrep(projectId: string, formData: FormData) {
  await requireAdmin();
  const style = String(formData.get("aiStyle") ?? "").trim();
  if (style) await db.project.update({ where: { id: projectId }, data: { aiStyle: style.slice(0, 300) } });
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (p.stage !== 7) return;
  await db.project.update({ where: { id: projectId }, data: { status: "scene_preparing" } });
  await db.event.create({ data: { projectId, type: "scene_prep_redone_by_tim" } });
  after(async () => {
    await prepareScenePlan(projectId);
    // Back to where it was: the customer was choosing, or Tim was checking.
    if (p.status === "scene_plan_tim") await db.project.update({ where: { id: projectId }, data: { status: "scene_plan_tim" } });
  });
  refresh();
}

/** Tim sends the plan back to the customer to change something. */
export async function reopenScenePlan(projectId: string) {
  await requireAdmin();
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (p.status !== "scene_plan_tim") return;
  await db.project.update({ where: { id: projectId }, data: { status: "scene_planning" } });
  await db.event.create({ data: { projectId, type: "scene_plan_reopened_by_tim" } });
  refresh();
}

/** DEC-007: payment after the scenario, before shooting and AI. Tim marks it; stage 8 opens. */
export async function markPaidAndCollect(projectId: string) {
  await requireAdmin();
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (p.status !== "scene_plan_tim") return;
  await db.project.update({ where: { id: projectId }, data: { paidAt: p.paidAt ?? new Date(), stage: 8, status: "collecting_assets" } });
  await db.event.create({ data: { projectId, type: "paid_marked" } });
  // DEC-009: AI scenes are made on the RTX 5090 ComfyUI right away.
  if ((await queueAllAiScenes(projectId)) > 0) after(() => runAiJobs(projectId));
  refresh();
}

// --- Stage 8: collecting, production package ----------------------------------------

/** Tim uploads an AI picture/clip, his own footage, or a Typecast narration for a scene. */
export async function uploadSceneAssetAdmin(projectId: string, sceneId: string, formData: FormData) {
  await requireAdmin();
  const scene = await db.scene.findFirst({ where: { id: sceneId, scenario: { projectId, status: "approved" } } });
  if (!scene) return;
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0 || !allowedMime(file.type)) return;
  const kind = formData.get("kind") === "narration" ? "narration" : "visual";
  const tool = String(formData.get("tool") ?? "").trim().slice(0, 40) || null;
  const source = kind === "visual" && (scene.choice === "ai_image" || scene.choice === "ai_video") ? "ai" : "tim";
  const filePath = await saveFile(projectId, file.type, Buffer.from(await file.arrayBuffer()));
  await addAsset({
    sceneId: scene.id,
    kind,
    source,
    filePath,
    mime: file.type,
    originalName: file.name,
    tool,
    audio: kind === "narration" ? Buffer.from(await file.arrayBuffer()) : undefined,
  });
  await db.event.create({ data: { projectId, type: "asset_uploaded_by_tim", detail: { sceneId, kind, source } } });
  await maybeReady(projectId);
  refresh();
}

/** Tim turns down a file (blurry, wrong scene). The scene goes back to waiting. */
export async function rejectAsset(projectId: string, assetId: string) {
  await requireAdmin();
  const a = await db.sceneAsset.findFirst({ where: { id: assetId, scene: { scenario: { projectId } } } });
  if (!a || a.status === "gone") return; // gone: a deleted customer photo (photoGone.ts)
  await db.sceneAsset.update({ where: { id: a.id }, data: { status: "rejected" } });
  await db.event.create({ data: { projectId, type: "asset_rejected_by_tim", detail: { sceneId: a.sceneId } } });
  await maybeReady(projectId);
  refresh();
}

/** Write the production package into the Work folder (never overwrites). */
export async function exportProjectPackage(projectId: string, _prev: string | null, formData: FormData): Promise<string | null> {
  await requireAdmin();
  if (onVercel()) {
    // The Work drive is on the Mac: the worker (scripts/worker.ts) writes the package.
    await db.event.create({ data: { projectId, type: "export_wanted", detail: { name: String(formData.get("name") ?? "") } } });
    return "Mac에서 내보내는 중이에요. 잠시 뒤 이 화면을 새로 고치면 보여요.";
  }
  try {
    const { dir, files } = await exportPackage(projectId, String(formData.get("name") ?? ""));
    await db.project.update({ where: { id: projectId }, data: { exportedTo: dir } });
    await db.event.create({ data: { projectId, type: "package_exported", detail: { dir, files } } });
    refresh();
    return `내보냄: ${dir} (파일 ${files}개 + 대본·시나리오)`;
  } catch (error) {
    return `내보내지 못함: ${error instanceof Error ? error.message : "알 수 없는 오류"}`;
  }
}

// --- Video: AI auto edit (default) or DaVinci Resolve (option), DEC-008 ----------------

export async function setEditMode(projectId: string, formData: FormData) {
  await requireAdmin();
  const mode = formData.get("editMode") === "resolve" ? "resolve" : "auto";
  await db.project.update({ where: { id: projectId }, data: { editMode: mode } });
  await db.event.create({ data: { projectId, type: "edit_mode_set", detail: { mode } } });
  refresh();
}

/** Make (or remake) the automatically edited video from what is collected now. */
export async function renderVideo(projectId: string) {
  await requireAdmin();
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (p.stage < 8 || p.status === "video_rendering") return;
  const { claimRemake } = await import("@/lib/photoGone");
  if (!(await claimRemake(projectId))) return refresh(); // the board says why: the good video must not be replaced by one without the customer's photos
  await db.event.create({ data: { projectId, type: "video_render_by_tim" } });
  after(() => renderAutoVideo(projectId));
  refresh();
}

export async function sendVideoToCustomer(projectId: string) {
  await requireAdmin();
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (!p.autoVideoPath || !["video_tim_review", "video_comment"].includes(p.status)) return;
  // Tim 2026-12-04: v4 (pictures approved first) — no [좋아요] step: hand the video over, then text the customer
  if (p.making === "v4" && p.picturesOkAt) {
    await db.project.update({ where: { id: projectId }, data: { status: "youtube_preparing" } });
    await db.event.create({ data: { projectId, type: "video_sent" } });
    const { finishVideo } = await import("@/lib/youtube");
    after(() => finishVideo(projectId));
    refresh();
    return;
  }
  await db.project.update({ where: { id: projectId }, data: { status: "video_customer_review" } });
  await db.event.create({ data: { projectId, type: "video_sent" } });
  refresh();
}

/** Tim pressed [보냈어요] after texting the customer from his phone. */
export async function textSent(id: string) {
  await requireAdmin();
  await markTextSent(id);
  refresh();
}

/** The words and a fresh link for one text (the link is made now; only its hash is kept). */
export async function textToCopy(id: string) {
  await requireAdmin();
  const t = await db.textTodo.findUniqueOrThrow({ where: { id }, include: { project: { select: { picturesAt: true, extraCents: true, videoKind: true, layoutC: true } } } });
  const until = t.project.picturesAt ? new Date(t.project.picturesAt.getTime() + PICTURE_HOURS * 3600 * 1000) : null;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "www.sayandkeep.com";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || /^\d/.test(host) ? "http" : "https");
  const { screenC } = await import("@/lib/talking");
  return textBody(t.kind, `${proto}://${host}${await textLinkPath(t.projectId)}`, until, t.project.extraCents, screenC(t.project));
}

/** Stage 8 / video comments: Tim lengthens or shortens a scene, then re-edits the video. */
export async function setSceneDuration(projectId: string, sceneId: string, formData: FormData) {
  await requireAdmin();
  const scene = await db.scene.findFirst({ where: { id: sceneId, scenario: { projectId, status: "approved" } } });
  const sec = Math.round(Number(formData.get("durationSec")));
  if (!scene || !Number.isFinite(sec) || sec < 2 || sec > 120) return;
  await db.scene.update({ where: { id: scene.id }, data: { durationSec: sec } });
  await db.event.create({ data: { projectId, type: "scene_length_by_tim", detail: { sceneId, sec } } });
  refresh();
}

// --- DEC-009: AI pictures/clips on the RTX 5090 ComfyUI (default) or Atlas Cloud (option) ----

export async function setAiProvider(projectId: string, formData: FormData) {
  await requireAdmin();
  const provider = formData.get("aiProvider") === "atlas" ? "atlas" : "comfyui";
  await db.project.update({ where: { id: projectId }, data: { aiProvider: provider } });
  await db.event.create({ data: { projectId, type: "ai_provider_set", detail: { provider } } });
  refresh();
}

/** "ComfyUI로 만들기" for one scene (also used to make it again). */
export async function makeSceneWithComfy(projectId: string, sceneId: string) {
  await requireAdmin();
  const scene = await db.scene.findFirst({ where: { id: sceneId, scenario: { projectId, status: "approved" } } });
  if (!scene) return;
  const job = await queueScene(scene.id);
  if (job) {
    await db.event.create({ data: { projectId, type: "ai_job_by_tim", detail: { sceneId } } });
    after(() => runAiJobs(projectId));
  }
  refresh();
}

/** Pick up jobs again (after a server restart, or once the relay is back). */
export async function resumeAiJobs(projectId: string) {
  await requireAdmin();
  after(() => runAiJobs(projectId));
  refresh();
}

/**
 * Tim 2026-12-11: the first 성우 recording is automatic (Mac worker, Typecast API); any recording after it is
 * Tim's approval: this button. The key is only on the Mac, so the worker makes it (event "narration_wanted").
 * With a sceneId: that scene is read again (the new file replaces the old one); without: every missing scene.
 */
export async function askNarrationAdmin(projectId: string, formData: FormData) {
  await requireAdmin();
  const sceneId = String(formData.get("sceneId") ?? "") || null;
  await db.event.create({ data: { projectId, type: "narration_wanted", detail: { sceneIds: sceneId ? [sceneId] : null } } });
  refresh();
}

/**
 * Tim 2026-12-04: "영상을 만들라고 꾸러미 보내기를 했는데 영상이 만들어지지 않습니다." The video starts by
 * itself once every scene has its picture and narration; the missing part was the Typecast narration.
 * Uploading it one scene at a time was slow, so: several files at once, matched by the scene number in
 * the file name (S03.mp3, 3.wav, 03_장면.m4a → scene 3).
 */
export async function uploadNarrationsAdmin(projectId: string, formData: FormData) {
  await requireAdmin();
  const { collectProgress } = await import("@/lib/collect");
  const prog = await collectProgress(projectId);
  if (!prog) return;
  const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  const used: number[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    const n = Number(file.name.match(/\d+/)?.[0]);
    const row = Number.isInteger(n) ? prog.rows[n - 1] : undefined;
    if (!row || !row.narrationBy || !allowedMime(file.type) || !file.type.startsWith("audio/")) {
      skipped.push(file.name);
      continue;
    }
    const data = Buffer.from(await file.arrayBuffer());
    const filePath = await saveFile(projectId, file.type, data);
    await addAsset({ sceneId: row.scene.id, kind: "narration", source: "tim", filePath, mime: file.type, originalName: file.name, tool: "Typecast", audio: data });
    used.push(n);
  }
  await db.event.create({ data: { projectId, type: "narrations_uploaded_by_tim", detail: { scenes: used, skipped } } });
  await maybeReady(projectId);
  refresh();
}

/** Only on Tim's Mac while testing: fill the missing narration with the Mac's Korean voice (Yuna), so a test video can be made. */
export const canTestVoice = async () => process.platform === "darwin" && !onVercel();

export async function fillTestNarration(projectId: string) {
  await requireAdmin();
  if (!(await canTestVoice())) return;
  const { collectProgress } = await import("@/lib/collect");
  const prog = await collectProgress(projectId);
  if (!prog) return;
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = mkdtempSync(path.join(tmpdir(), "sak-voice-"));
  let made = 0;
  for (const [i, r] of prog.rows.entries()) {
    if (r.narration !== "waiting_tim" || !r.scene.narration.trim()) continue;
    const aiff = path.join(dir, `${i + 1}.aiff`);
    const m4a = path.join(dir, `${i + 1}.m4a`);
    execFileSync("say", ["-v", "Yuna", "-o", aiff, r.scene.narration]);
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", aiff, "-c:a", "aac", m4a]);
    const filePath = await saveFile(projectId, "audio/mp4", readFileSync(m4a));
    await addAsset({ sceneId: r.scene.id, kind: "narration", source: "tim", filePath, mime: "audio/mp4", originalName: `test_voice_S${String(i + 1).padStart(2, "0")}.m4a`, tool: "Mac 시험 목소리" });
    made++;
  }
  await db.event.create({ data: { projectId, type: "test_narration_by_tim", detail: { scenes: made } } });
  await maybeReady(projectId);
  refresh();
}
