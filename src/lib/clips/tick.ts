import { db } from "../db";
import { logEvent } from "../flow";
import { addText } from "../texts";
import { stopIfErased } from "../erased";
import { removeFile } from "../storage";
import { CLIP_KEEP_DAYS, CLIP_WARN_DAYS, EDIT_HOURS, latestPlan, type Plan } from "./common";
import { dropWorkFiles, lookAll } from "./look";
import { EDIT_RULES } from "./rules";
import { approveEdit } from "./approve";
import { editDeadline, finalDeadline, finishClips } from "./clock";

export { approveEdit };
import { makePlan, revisePlan } from "./plan";
import { renderPlan } from "./render";
import { chapterVoices, typecastAll, voicesMissing, writeVoiceScript } from "./voice";

/**
 * DEC-050 ③ 영상 편집 — the Mac worker's part (scripts/worker.ts calls clipsTick every 2 s while it is awake):
 *   clips_looking  → look at every file (4절) → edit_making
 *   edit_making    → the first plan, or the customer's one-line request (6절), then the 720p draft → edit_review
 *   edit_review    → 48 h after the edit_ready text without an answer: approved → final_making (DEC-052: music only)
 *   voice_script   → (only when the customer asked for a voice) a draft of the chapter texts from their own facts
 *   voice_typecast → Typecast (API key) or Tim's to-do; when every chapter has its voice → final_making
 *   final_making   → the 1080p video (music only, or with the voice the customer added) → clips_final_review
 *   clips_final_review → 7 days without an answer: finished like [좋아요, 받을게요] → delivered (D6, Tim 2026-12-13)
 *   delivered      → 23 days later a text, 30 days later the originals are deleted (2절 보관)
 * One job per story at a time; a failed step marks the story clips_failed (Tim looks) and is not retried in a loop.
 */
const busy = new Set<string>();
/** Is a file, a plan or a video being worked on right now? The worker does not rest then (lib/rhythm). */
export const clipsBusy = () => busy.size > 0;
const msg = (e: unknown) => (e instanceof Error ? e.message.slice(0, 300) : String(e));

async function fail(projectId: string, step: string, e: unknown, log: (m: string) => void) {
  if (await db.project.count({ where: { id: projectId, erasedAt: { not: null } } })) return log(`③ 지운 이야기라 멈춤 ${projectId}`);
  log(`③ 실패 ${step}: ${msg(e)}`);
  await db.project.update({ where: { id: projectId, erasedAt: null }, data: { status: "clips_failed" } });
  await logEvent(projectId, "clips_failed", { step, error: msg(e) });
}

function job(projectId: string, name: string, log: (m: string) => void, fn: () => Promise<void>) {
  if (busy.has(projectId)) return;
  busy.add(projectId);
  log(`③ ${name} 시작 ${projectId}`);
  void fn()
    .then(() => log(`③ ${name} 끝 ${projectId}`))
    .catch((e) => fail(projectId, name, e, log))
    .finally(() => busy.delete(projectId));
}

/** The latest draft plan → 720p video, shown to the customer. */
async function renderDraft(projectId: string, log: (m: string) => void) {
  const row = await db.editPlan.findFirstOrThrow({ where: { projectId, status: "draft" }, orderBy: { version: "desc" } });
  const r = await renderPlan(projectId, row.id, "draft", undefined, log);
  await stopIfErased(projectId, [r.key, ...r.thumbs.map((t) => t.key)]);
  await db.$transaction([
    db.editPlan.updateMany({ where: { projectId, status: "shown" }, data: { status: "replaced" } }),
    db.editPlan.update({ where: { id: row.id }, data: { status: "shown", draftKey: r.key, thumbs: r.thumbs, error: null } }),
    db.project.update({ where: { id: projectId, erasedAt: null }, data: { status: "edit_review", editAt: new Date() } }),
  ]);
  // D3 (Tim 2026-12-13): a remade edit gets the same text as the first one (it is approved by itself 48 h after it
  // too); an older one Tim has not sent yet is not needed any more
  await db.textTodo.updateMany({ where: { projectId, kind: "edit_ready", status: "due" }, data: { status: "skipped" } });
  await addText(projectId, "edit_ready");
  await logEvent(projectId, "edit_draft_ready", { version: row.version, sec: Math.round(r.seconds) });
}


export async function clipsTick(log: (m: string) => void = console.log) {
  // 1. look at the files
  for (const p of await db.project.findMany({ where: { videoKind: "clips", status: "clips_looking" }, select: { id: true } })) {
    job(p.id, "보기", log, async () => {
      const failed = await lookAll(p.id, log);
      const ready = await db.clip.count({ where: { projectId: p.id, status: "ready" } });
      if (!ready) throw new Error(`no file could be looked at (${failed} failed)`);
      await db.project.update({ where: { id: p.id, erasedAt: null }, data: { status: "edit_making" } });
      await logEvent(p.id, "clips_looked", { ready, failed });
    });
  }
  // 2. plans and drafts
  for (const p of await db.project.findMany({ where: { videoKind: "clips", status: "edit_making" }, select: { id: true } })) {
    job(p.id, "편집", log, async () => {
      const latest = await latestPlan(p.id);
      const request = await db.event.findFirst({ where: { projectId: p.id, type: "edit_request", createdAt: { gt: latest?.createdAt ?? new Date(0) } }, orderBy: { createdAt: "desc" } });
      if (!latest) await makePlan(p.id);
      else if (request && latest.status === "shown") {
        const text = String((request.detail as { text?: string } | null)?.text ?? "");
        const { changes } = await revisePlan(p.id, latest.version, text);
        await logEvent(p.id, "edit_revised", { changes });
      }
      await renderDraft(p.id, log);
    });
  }
  // 3. 48 h without an answer → approved. D9 (Tim 2026-12-13): counted from the edit_ready text (clock.ts), the same
  // deadline the customer's screen shows
  const due = await db.project.findMany({ where: { videoKind: "clips", status: "edit_review", editAt: { lt: new Date(Date.now() - EDIT_HOURS * 3600 * 1000) } }, select: { id: true, editAt: true } });
  for (const p of due) {
    const until = await editDeadline(p.id, p.editAt);
    if (until && until.getTime() <= Date.now() && (await approveEdit(p.id, "time"))) log(`③ 편집 48시간 지나 확정 ${p.id}`);
  }

  // 4. chapter texts
  for (const p of await db.project.findMany({ where: { videoKind: "clips", status: "voice_script" }, select: { id: true } })) {
    const row = await db.editPlan.findFirst({ where: { projectId: p.id, status: "approved" }, orderBy: { version: "desc" } });
    if (!row || !EDIT_RULES.aiVoiceDraft || (row.json as Plan).chapters.some((c) => c.voice)) continue;
    job(p.id, "목소리 글", log, async () => {
      await writeVoiceScript(p.id);
    });
  }
  // 5. narrator
  for (const p of await db.project.findMany({ where: { videoKind: "clips", status: "voice_typecast" }, select: { id: true, voicePick: true, code: true } })) {
    const row = await db.editPlan.findFirst({ where: { projectId: p.id, status: "approved" }, orderBy: { version: "desc" } });
    if (!row) continue;
    const missing = await voicesMissing(p.id, row.json as Plan);
    if (!missing.length) {
      await db.project.update({ where: { id: p.id, erasedAt: null }, data: { status: "final_making" } });
      continue;
    }
    if (process.env.TYPECAST_API_KEY) job(p.id, "성우", log, async () => void (await typecastAll(p.id, p.voicePick)));
    else if (!(await db.event.findFirst({ where: { projectId: p.id, type: "tim_alert_clips_narration" } }))) {
      await logEvent(p.id, "tim_alert_clips_narration", { chapters: missing.map((m) => m.i + 1) });
      const { notifyMac } = await import("../timAlert");
      const { voiceOf } = await import("../voices");
      const v = voiceOf(p.voicePick);
      await notifyMac(`🎙 ③ 성우 목소리 만들 차례 · ${p.code}`, `장 ${missing.length}개. 관리 화면 ③ 영상 편집에서 장마다 Typecast 파일을 올려 주세요${v ? ` (${v.name} · ${v.typecast})` : ""}.`);
    }
  }
  // 6. the finished video
  for (const p of await db.project.findMany({ where: { videoKind: "clips", status: "final_making" }, select: { id: true } })) {
    job(p.id, "완성", log, async () => {
      const row = await db.editPlan.findFirstOrThrow({ where: { projectId: p.id, status: "approved" }, orderBy: { version: "desc" } });
      const voices = await chapterVoices(p.id, row.json as Plan);
      const r = await renderPlan(p.id, row.id, "final", voices, log);
      await stopIfErased(p.id, [r.key, ...r.thumbs.map((t) => t.key)]);
      await db.editPlan.update({ where: { id: row.id }, data: { finalKey: r.key } });
      await db.project.update({ where: { id: p.id, erasedAt: null }, data: { status: "clips_final_review", autoVideoPath: r.key } });
      await logEvent(p.id, "clips_final_ready", { sec: Math.round(r.seconds), voices: voices.size, notes: r.notes });
      await db.textTodo.updateMany({ where: { projectId: p.id, kind: { in: ["video_check", "clips_video_check"] }, status: "due" }, data: { status: "skipped" } });
      await addText(p.id, "clips_video_check"); // D15: ③'s own words
    });
  }
  // 6-1. D6 (Tim 2026-12-13): the finished video, 7 days without an answer → finished, like [좋아요, 받을게요]
  for (const p of await db.project.findMany({ where: { videoKind: "clips", status: "clips_final_review" }, select: { id: true } })) {
    const until = await finalDeadline(p.id);
    if (until && until.getTime() <= Date.now() && (await finishClips(p.id, "time"))) log(`③ 완성본 7일 지나 마무리 ${p.id}`);
  }
  // 7. 2절 보관: the originals 30 days after delivery (a text 7 days before)
  const old = await db.project.findMany({
    where: { videoKind: "clips", status: "delivered", clipsGoneAt: null, deliveredAt: { lt: new Date(Date.now() - (CLIP_KEEP_DAYS - CLIP_WARN_DAYS) * 86400000) } },
    select: { id: true, deliveredAt: true },
  });
  for (const p of old) {
    if (!(await db.textTodo.findFirst({ where: { projectId: p.id, kind: "clips_delete_soon" } }))) await addText(p.id, "clips_delete_soon");
    if (p.deliveredAt!.getTime() > Date.now() - CLIP_KEEP_DAYS * 86400000) continue;
    const clips = await db.clip.findMany({ where: { projectId: p.id, status: { notIn: ["gone", "removed"] } } });
    for (const c of clips) {
      await removeFile(c.key).catch(() => {});
      await db.clip.update({ where: { id: c.id }, data: { status: "gone" } });
    }
    await dropWorkFiles(p.id).catch(() => {});
    await db.project.update({ where: { id: p.id, erasedAt: null }, data: { clipsGoneAt: new Date() } });
    await logEvent(p.id, "clips_originals_deleted", { files: clips.length });
    log(`③ 원본 ${clips.length}개 지움 ${p.id}`);
  }
}
