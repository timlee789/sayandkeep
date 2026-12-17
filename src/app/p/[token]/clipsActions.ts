"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { resolveToken } from "@/lib/access";
import { logEvent } from "@/lib/flow";
import { openStoryPayment } from "@/lib/customer";
import { addExtra } from "@/lib/extras";
import { voiceOf } from "@/lib/voices";
import { CLIPS_MAX_SEC } from "@/lib/price";
import { EDIT_FIX_CENTS, FREE_EDIT_FIXES, MOODS, WHO, latestPlan, planSec, timeOrder, type ClipAsk, type Mood, type Plan } from "@/lib/clips/common";
import { approveEdit } from "@/lib/clips/approve";
import { finishClips, reportClipsDifferent } from "@/lib/clips/clock";
import { clipsTarget } from "@/lib/clips/hearts";
import { voicesMissing } from "@/lib/clips/voiceWeb";
import { EDIT_RULES } from "@/lib/clips/rules";
import { removeFile } from "@/lib/storage";

/** DEC-050 ③ 영상 편집 — the customer's buttons. Every one checks the link, the kind and the step. */
async function ctx(token: string, ...statuses: string[]) {
  const found = await resolveToken(token);
  if (!found) throw new Error("이 화면은 지난 링크예요. 영상 리스트에서 다시 열어 주세요.");
  if (found.participant.role !== "subject" || found.project.videoKind !== "clips") throw new Error("이 링크로는 할 수 없는 일입니다.");
  if (statuses.length && !statuses.includes(found.project.status)) throw new Error("지금은 할 수 없는 일이에요. 화면을 새로 열어 주세요.");
  return found;
}
const str = (f: FormData, k: string, max = 300) => String(f.get(k) ?? "").trim().slice(0, max);

// --- 2절 올리기 ---------------------------------------------------------------------------------------
/** D11 (Tim 2026-12-13): the one finish (the upload screen's [이대로 편집 맡기기]); a problem comes back as words to show
 * (Next hides a thrown message in production). */
export async function uploadsDone(token: string, formData: FormData): Promise<{ error?: string }> {
  const found = await ctx(token, "clips_upload").catch((e: Error) => e);
  if (found instanceof Error) return { error: found.message };
  const { project } = found;
  if (formData.get("consent") !== "on") return { error: "동의에 표시해 주세요." };
  const ready = await db.clip.count({ where: { projectId: project.id, status: "uploaded" } });
  if (!ready) return { error: "먼저 영상이나 사진을 올려 주세요." };
  // files that never finished are left out (the customer was told on the page)
  await db.clip.updateMany({ where: { projectId: project.id, status: "uploading" }, data: { status: "removed" } });
  await db.project.update({ where: { id: project.id }, data: { status: "clips_questions" } });
  await logEvent(project.id, "clips_uploads_done", { files: ready, consent: true });
  refresh();
  return {};
}

export async function removeClip(token: string, clipId: string) {
  const { project } = await ctx(token, "clips_upload");
  const clip = await db.clip.findFirst({ where: { id: clipId, projectId: project.id } });
  if (!clip || clip.status === "removed") return;
  await db.clip.update({ where: { id: clip.id }, data: { status: "removed" } });
  await removeFile(clip.key).catch(() => {});
  await logEvent(project.id, "clip_removed", { name: clip.name });
  refresh();
}

/** D5 (Tim 2026-12-13): the parts picked in one file are dropped (the whole file is left to us) — from the file list. */
export async function clearPick(token: string, clipId: string) {
  const { project } = await ctx(token, "clips_upload");
  const clip = await db.clip.findFirst({ where: { id: clipId, projectId: project.id } });
  if (!clip?.pick) return;
  await db.clip.update({ where: { id: clip.id }, data: { pick: Prisma.DbNull } });
  await logEvent(project.id, "clip_pick_cleared", { name: clip.name });
  refresh();
}

export async function backToUpload(token: string) {
  const { project } = await ctx(token, "clips_questions");
  if (project.paidAt) return;
  await db.project.update({ where: { id: project.id }, data: { status: "clips_upload" } });
  refresh();
}

// --- 3절 몇 가지 물음 → 결제 ------------------------------------------------------------------------
export async function saveAsk(token: string, formData: FormData) {
  const { project } = await ctx(token, "clips_questions");
  const where = str(formData, "where", 120);
  if (!where) throw new Error("어디를 다녀오셨는지 적어 주세요.");
  const mood = (MOODS.find((m) => m.k === formData.get("mood"))?.k ?? "calm") as Mood;
  const order = formData.get("order") === "customer" ? "customer" : "time";
  const ask: ClipAsk = {
    where,
    who: (WHO as readonly string[]).includes(str(formData, "who")) ? str(formData, "who") : "가족",
    whoNote: str(formData, "whoNote", 120) || undefined,
    lengthSec: 0, // DEC-054: the AI's length, set below from the files
    mood,
    must: str(formData, "must", 300) || undefined,
    avoid: str(formData, "avoid", 300) || undefined,
    order,
    orderNote: order === "customer" ? str(formData, "orderNote", 300) || undefined : undefined,
    faces: str(formData, "faces", 300) || undefined,
    name: str(formData, "name", 60) || undefined,
    tz: str(formData, "tz", 60) || undefined,
  };
  // DEC-054: no length to pick — the AI's part from the videos left to us, plus the customer's parts, at most 20 minutes.
  // The customer's parts alone past it are not taken (never cut quietly).
  const files = await db.clip.findMany({ where: { projectId: project.id, status: "uploaded" }, select: { pick: true, durationSec: true, kind: true, size: true } });
  const t = clipsTarget(files, CLIPS_MAX_SEC);
  if (t.over) throw new Error(`고르신 곳이 모두 ${Math.ceil(t.picked / 60)}분쯤이에요. ${CLIPS_MAX_SEC / 60}분까지 만들 수 있어요. 고른 곳을 줄여 주세요.`);
  ask.lengthSec = Math.max(30, t.target);
  await db.project.update({ where: { id: project.id }, data: { clipAsk: ask as object, topic: where, targetSec: ask.lengthSec } });
  await logEvent(project.id, "clips_asked", { targetSec: ask.lengthSec, picked: Math.round(t.picked), mood, order });
  if (!project.accountId) throw new Error("로그인이 필요해요.");
  if (project.paidAt) {
    // answers changed after paying (should not happen): just go on
    refresh();
    return;
  }
  const pay = await openStoryPayment(project.accountId, project.id);
  redirect(`/pay?id=${pay.id}`);
}

// --- 6절 편집 확인 ------------------------------------------------------------------------------------
/** The customer's own changes go to a "pending" copy until [고친 대로 다시 만들기]. */
async function pending(projectId: string) {
  const cur = await latestPlan(projectId);
  if (!cur) throw new Error("편집본이 아직 없어요.");
  if (cur.status === "pending") return cur;
  if (cur.status !== "shown") throw new Error("지금은 고칠 수 없어요.");
  return db.editPlan.create({ data: { projectId, version: cur.version + 1, json: cur.json as object, status: "pending", why: "" } });
}
async function savePending(id: string, plan: Plan, why: string) {
  const row = await db.editPlan.findUniqueOrThrow({ where: { id } });
  await db.editPlan.update({ where: { id }, data: { json: timeOrder(plan) as object, why: [row.why, why].filter(Boolean).join(" · ").slice(0, 1000) } });
}

export async function editRemove(token: string, shotId: string) {
  const { project } = await ctx(token, "edit_review");
  const row = await pending(project.id);
  const plan = row.json as Plan;
  let where = 0;
  for (const [ci, c] of plan.chapters.entries()) {
    const i = c.shots.findIndex((s) => s.id === shotId);
    if (i < 0) continue;
    where = ci + 1;
    c.shots.splice(i, 1);
    if (c.spare.length) c.shots.push({ ...c.spare.shift()! }); // a spare shot keeps the chapter's length
    if (!c.shots.length) plan.chapters = plan.chapters.filter((x) => x !== c);
    break;
  }
  if (where) await savePending(row.id, plan, `${where}장 장면 하나 빼기`);
  refresh();
}

export async function editUndoRemove(token: string) {
  const { project } = await ctx(token, "edit_review");
  const cur = await latestPlan(project.id);
  if (cur?.status === "pending") await db.editPlan.update({ where: { id: cur.id }, data: { status: "replaced" } });
  refresh();
}

export async function editLength(token: string, chapter: number, more: boolean) {
  const { project } = await ctx(token, "edit_review");
  const row = await pending(project.id);
  const plan = row.json as Plan;
  const c = plan.chapters[chapter];
  if (!c) return;
  if (more && c.spare.length) {
    if (planSec(plan) + c.spare[0].out - c.spare[0].in > CLIPS_MAX_SEC) throw new Error(`${CLIPS_MAX_SEC / 60}분까지 만들 수 있어요.`);
    c.shots.push(c.spare.shift()!);
  }
  else if (!more && c.shots.length > 1) {
    // the last quiet shot goes back to the spares (people talking stay)
    const i = c.shots.map((s) => s.sound).lastIndexOf("music");
    const [s] = c.shots.splice(i >= 0 ? i : c.shots.length - 1, 1);
    c.spare.unshift(s);
  }
  await savePending(row.id, plan, `${chapter + 1}장 ${more ? "길게" : "짧게"}`);
  refresh();
}

/** Moving a chapter is the customer's own order (DEC-050 allows it); [찍은 순서로 되돌리기] goes back. */
export async function editMove(token: string, chapter: number, up: boolean) {
  const { project } = await ctx(token, "edit_review");
  const row = await pending(project.id);
  const plan = row.json as Plan;
  const j = up ? chapter - 1 : chapter + 1;
  if (j < 0 || j >= plan.chapters.length) return;
  [plan.chapters[chapter], plan.chapters[j]] = [plan.chapters[j], plan.chapters[chapter]];
  plan.order = "customer";
  await savePending(row.id, plan, `${chapter + 1}장 ${up ? "앞으로" : "뒤로"}`);
  refresh();
}

export async function editTimeOrder(token: string) {
  const { project } = await ctx(token, "edit_review");
  const row = await pending(project.id);
  const plan = row.json as Plan;
  plan.order = "time";
  await savePending(row.id, plan, "찍은 순서로");
  refresh();
}

/** DEC-043 way: re-made drafts are free twice, then $1 each, charged once at the end. */
async function countFix(projectId: string, fixes: number) {
  await db.project.update({ where: { id: projectId }, data: { editFixes: { increment: 1 } } });
  if (fixes + 1 > FREE_EDIT_FIXES) await addExtra(projectId, EDIT_FIX_CENTS, "video", { clips: "edit_fix", n: fixes + 1 });
}

export async function editRemake(token: string) {
  const { project } = await ctx(token, "edit_review");
  const cur = await latestPlan(project.id);
  if (cur?.status !== "pending") return;
  await db.editPlan.update({ where: { id: cur.id }, data: { status: "draft" } });
  await countFix(project.id, project.editFixes);
  await db.project.update({ where: { id: project.id }, data: { status: "edit_making" } });
  await logEvent(project.id, "edit_remake", { version: cur.version, why: cur.why });
  refresh();
}

export async function editRequest(token: string, formData: FormData) {
  const { project } = await ctx(token, "edit_review");
  const t = str(formData, "text", 500);
  if (!t) return;
  // the words go to Claude with the draft they saw; taps not yet re-made are dropped (the screen says the words win)
  const cur = await latestPlan(project.id);
  if (cur?.status === "pending") await db.editPlan.update({ where: { id: cur.id }, data: { status: "replaced" } });
  await countFix(project.id, project.editFixes);
  await logEvent(project.id, "edit_request", { text: t });
  await db.project.update({ where: { id: project.id }, data: { status: "edit_making" } });
  refresh();
}

export async function editOk(token: string) {
  const { project } = await ctx(token, "edit_review");
  await approveEdit(project.id, "customer");
  refresh();
}

// --- DEC-052 목소리는 고객이 정함 · 8절 글·녹음 ----------------------------------------------------------
async function approved(projectId: string) {
  return db.editPlan.findFirstOrThrow({ where: { projectId, status: "approved" }, orderBy: { version: "desc" } });
}

/** DEC-052: the finished video (music only) is shown first; the voice step opens only when the customer asks for it. */
export async function voiceStart(token: string) {
  const { project } = await ctx(token, "clips_final_review");
  await db.project.update({ where: { id: project.id }, data: { status: "voice_pick" } });
  await logEvent(project.id, "clips_voice_start");
  refresh();
}

export async function voiceChoose(token: string, formData: FormData) {
  const { project } = await ctx(token, "voice_pick");
  const kind = String(formData.get("voice"));
  const row = await approved(project.id);
  const plan = row.json as Plan;
  if (kind === "none") {
    // the video they saw had no voice → back to it; it had one → made again without
    const hadVoice = (plan.voice === "self" || plan.voice === "typecast") && plan.chapters.some((c) => c.voice?.on);
    plan.voice = "none";
    await db.editPlan.update({ where: { id: row.id }, data: { json: plan as object } });
    await db.project.update({ where: { id: project.id }, data: { status: hadVoice || !row.finalKey ? "final_making" : "clips_final_review", narrationVoice: "none" } });
  } else {
    plan.voice = kind === "typecast" ? "typecast" : "self";
    const voicePick = kind === "typecast" ? (voiceOf(String(formData.get("pick")))?.key ?? "f05") : null;
    // RULES 5절 / TIM 8-4: without the AI draft the customer starts from empty boxes (the worker writes nothing)
    if (!EDIT_RULES.aiVoiceDraft) for (const c of plan.chapters) c.voice ??= { text: "", on: true };
    await db.editPlan.update({ where: { id: row.id }, data: { json: plan as object } });
    await db.project.update({ where: { id: project.id }, data: { status: "voice_script", narrationVoice: kind === "typecast" ? "typecast" : "self_read", voicePick } });
  }
  await logEvent(project.id, "clips_voice_pick", { kind });
  refresh();
}

/** D14 (Tim 2026-12-13): [‹ 이전] / [그대로 두기] on 목소리 넣을까요? — back to the finished video as it is, nothing changed. */
export async function voiceKeep(token: string) {
  const { project } = await ctx(token, "voice_pick");
  const row = await approved(project.id);
  await db.project.update({ where: { id: project.id }, data: { status: row.finalKey ? "clips_final_review" : "final_making" } });
  await logEvent(project.id, "clips_voice_keep");
  refresh();
}

/** The texts written so far are kept (D14, Tim 2026-12-13: going back used to drop them). */
function readTexts(plan: Plan, formData: FormData) {
  plan.chapters.forEach((c, i) => {
    if (!formData.has(`text_${i}`)) return;
    const t = str(formData, `text_${i}`, 400);
    c.voice = { text: t, on: formData.get(`on_${i}`) === "on" && Boolean(t) };
  });
  if (formData.has("subtitles")) plan.subtitles = formData.get("subtitles") === "on"; // DEC-052: off unless the customer turns them on
}

export async function voiceBackToPick(token: string, formData?: FormData) {
  const { project } = await ctx(token, "voice_script");
  if (formData) {
    const row = await approved(project.id);
    const plan = row.json as Plan;
    readTexts(plan, formData);
    await db.editPlan.update({ where: { id: row.id }, data: { json: plan as object } });
  }
  await db.project.update({ where: { id: project.id }, data: { status: "voice_pick" } });
  refresh();
}

export async function voiceSaveTexts(token: string, formData: FormData) {
  const { project } = await ctx(token, "voice_script");
  const row = await approved(project.id);
  const plan = row.json as Plan;
  readTexts(plan, formData);
  await db.editPlan.update({ where: { id: row.id }, data: { json: plan as object } });
  // a text that changed needs its recording again
  const reads = await db.scriptRead.findMany({ where: { projectId: project.id, status: "ok" } });
  for (const r of reads) if (plan.chapters[r.no - 1]?.voice?.text !== r.text) await db.scriptRead.update({ where: { id: r.id }, data: { status: "replaced" } });
  const any = plan.chapters.some((c) => c.voice?.on);
  const next = !any ? "final_making" : plan.voice === "typecast" ? "voice_typecast" : "voice_reading";
  await db.project.update({ where: { id: project.id }, data: { status: next } });
  await logEvent(project.id, "clips_voice_texts", { chapters: plan.chapters.filter((c) => c.voice?.on).length, next });
  refresh();
}

export async function voiceBackToTexts(token: string) {
  const { project } = await ctx(token, "voice_reading");
  await db.project.update({ where: { id: project.id }, data: { status: "voice_script" } });
  refresh();
}

export async function readingDone(token: string) {
  const { project } = await ctx(token, "voice_reading");
  const row = await approved(project.id);
  // D8 (Tim 2026-12-13): the button is off until every chapter is read; a late tap just shows the screen again
  if ((await voicesMissing(project.id, row.json as Plan)).length) {
    refresh();
    return;
  }
  await db.project.update({ where: { id: project.id }, data: { status: "final_making" } });
  await logEvent(project.id, "clips_reading_done");
  refresh();
}

// --- 10절 완성 확인 -----------------------------------------------------------------------------------
export async function finalOk(token: string) {
  const { project } = await ctx(token, "clips_final_review");
  // D6 (Tim 2026-12-13): the same finish as 7 days without an answer (lib/clips/clock.ts)
  await finishClips(project.id, "customer");
  refresh();
}

/** One line about the finished video → Tim reads it (status clips_comment). */
export async function finalComment(token: string, formData: FormData) {
  const { project } = await ctx(token, "clips_final_review");
  const t = str(formData, "text", 600);
  if (!t) return;
  await db.project.update({ where: { id: project.id }, data: { status: "clips_comment", videoComment: t } });
  await logEvent(project.id, "clips_final_comment", { text: t });
  refresh();
}

/** The finished video came out different: 3 days after it was received, as /promise says. */
export async function clipsDifferent(token: string, words: string): Promise<{ refused?: string }> {
  const { project } = await ctx(token);
  return reportClipsDifferent(project.id, words);
}
