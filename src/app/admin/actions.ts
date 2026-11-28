"use server";

import { cookies } from "next/headers";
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
    data: { gatePlan: formData.get("gatePlan") === "on", gateDraft: formData.get("gateDraft") === "on" },
  });
  refresh();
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
    db.project.update({ where: { id: projectId }, data: { stage: 6, status: "draft_customer_review" } }),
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
