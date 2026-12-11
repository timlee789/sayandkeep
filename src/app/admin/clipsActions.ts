"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { isAdmin } from "@/lib/access";
import { logEvent } from "@/lib/flow";
import { allowedMime } from "@/lib/storage";
import { saveNarration, voicesMissing } from "@/lib/clips/voiceWeb";
import type { Plan } from "@/lib/clips/common";

/** DEC-050 ③ 영상 편집 — Tim's buttons on the admin page. */
async function requireAdmin() {
  if (!(await isAdmin())) redirect("/admin/login");
}

/** After clips_failed: go back to the step that broke (the worker picks it up again). */
export async function clipsRetry(projectId: string) {
  await requireAdmin();
  const approved = await db.editPlan.findFirst({ where: { projectId, status: "approved" } });
  const anyPlan = await db.editPlan.findFirst({ where: { projectId } });
  const ready = await db.clip.count({ where: { projectId, status: "ready" } });
  await db.clip.updateMany({ where: { projectId, status: "failed" }, data: { status: "uploaded", error: null } });
  const to = approved ? "final_making" : anyPlan || ready ? "edit_making" : "clips_looking";
  // a draft that broke while rendering: back to "draft" so it is rendered again
  if (to === "edit_making") await db.editPlan.updateMany({ where: { projectId, status: "draft", draftKey: null, error: { not: null } }, data: { error: null } });
  await db.project.update({ where: { id: projectId }, data: { status: to } });
  await logEvent(projectId, "clips_retry", { to });
  refresh();
}

/** 성우 narration made by Tim in Typecast, one chapter at a time (voice_typecast). */
export async function clipsNarration(projectId: string, formData: FormData) {
  await requireAdmin();
  const chapter = Number(formData.get("chapter"));
  const file = formData.get("audio");
  if (!(file instanceof File) || !file.size) throw new Error("파일을 골라 주세요.");
  const mime = file.type || "audio/mpeg";
  if (!allowedMime(mime) || !mime.startsWith("audio/")) throw new Error(`이 파일은 받을 수 없어요 (${mime}).`);
  const row = await db.editPlan.findFirstOrThrow({ where: { projectId, status: "approved" }, orderBy: { version: "desc" } });
  const plan = row.json as Plan;
  const c = plan.chapters[chapter];
  if (!c?.voice?.on) throw new Error("목소리를 넣지 않는 장이에요.");
  await saveNarration(projectId, chapter + 1, c.voice.text, Buffer.from(await file.arrayBuffer()), mime);
  await logEvent(projectId, "clips_narration_uploaded", { chapter: chapter + 1 });
  // the worker moves on to final_making once nothing is missing; say so here too for a quick finish
  if (!(await voicesMissing(projectId, plan)).length) await db.project.update({ where: { id: projectId, status: "voice_typecast" }, data: { status: "final_making" } }).catch(() => {});
  refresh();
}

/** The customer's words about the finished video were handled: show the final video again. */
export async function clipsBackToFinal(projectId: string) {
  await requireAdmin();
  await db.project.update({ where: { id: projectId }, data: { status: "clips_final_review" } });
  await logEvent(projectId, "clips_back_to_final");
  refresh();
}

/** Re-render the final (after Tim changed something by hand, or the customer's words). */
export async function clipsRemakeFinal(projectId: string) {
  await requireAdmin();
  await db.project.update({ where: { id: projectId }, data: { status: "final_making" } });
  await logEvent(projectId, "clips_remake_final");
  refresh();
}
