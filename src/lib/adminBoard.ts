import { db } from "./db";
import { STATUS, statusLabel } from "./status";
import { showPhone } from "./customer";
import { collectProgress } from "./collect";
import { voiceOf } from "./voices";
import { DIFFERENT_DAYS, PICTURE_HOURS, REMIND_HOURS, UNSEEN_FREE_SCENES } from "./texts";
import { macState } from "./workerBeat";
import { AUTO_EVENTS } from "./narrationAuto";

/**
 * Tim 2026-12-04: "어떤 고객의 어떤 이야기가 어떤 단계에 있는지 모르겠어요 … 내가 뭘 승인해야 하는지도
 * 한눈에." The admin home is built from this: every story in one of 7 steps (the v4 way), who has to
 * act next, how long it has been like this, and Tim's to-do list on top.
 */

export const PHASES = [
  { key: "story", label: "이야기 듣기", hint: "고객이 말하고, AI가 받아써요" },
  { key: "text", label: "글 다듬기", hint: "고객이 글을 보고 골라요" },
  { key: "look", label: "그림체 · 마지막 확인", hint: "결제 전" },
  { key: "scenes", label: "장면 만들기", hint: "결제함 · 장면 나누기 → AI 그림 (7단계는 자동, 그림으로 못 만들 내용일 때만 Tim)" },
  { key: "pictures", label: "고객 확인", hint: `② 대본 읽기 · 그림 ${PICTURE_HOURS}시간` },
  { key: "video", label: "영상 만들기", hint: "움직임 · 내레이션 · Tim 영상 확인 (7단계는 고객에게 바로)" },
  { key: "done", label: "완성", hint: "받아 가기 · 3일 동안 '다르게 나왔어요'" },
] as const;

export type Next = "tim" | "customer" | "ai" | "end";
export const NEXT_LABEL: Record<Next, string> = { tim: "Tim 차례", customer: "고객 차례", ai: "AI가 하는 중", end: "끝" };

export type BoardRow = {
  id: string;
  code: string;
  who: string;
  phone: string | null;
  topic: string;
  status: string;
  label: string;
  phase: number; // index in PHASES (v4), -1 for the old ways
  next: Next;
  since: Date;
  paidCents: number | null;
  kind: "now" | "old" | "test";
  todo: string | null; // what Tim has to do, in a few words
  note: string | null; // the customer's words, the voice to use …
  stuck: boolean; // the AI should have moved on by now
  area: "customer" | "make"; // where its to-do is shown (lib/adminTodo)
};

const HOUR = 3600 * 1000;
const STUCK_HOURS = 2;

const PHASE_OF: Record<string, number> = {
  telling: 0, hearing: 0, hearing_failed: 0, unclear: 0,
  own_making: 1, own_review: 1, polishing: 1, fixing: 1, fix_review: 1, scenario_length: 1,
  draft_pending: 1, draft_generating: 1, draft_tim_review: 1, draft_failed: 1, draft_customer_review: 1, revising: 1, revision_tim: 1, approved: 1,
  look_style: 2, look_photo: 2, look_confirm: 2,
  scenario_generating: 3, scenario_tim_review: 3, scenario_failed: 3, scenario_approved: 3, scene_preparing: 3, scene_planning: 3, scene_plan_tim: 3,
  pictures_tim_review: 4, pictures_review: 4, reading: 4, voice_cutting: 4, canceled: 6,
  assets_ready: 5, video_rendering: 5, video_failed: 5, video_tim_review: 5, video_customer_review: 5, video_approved: 5,
  youtube_preparing: 5, youtube_review: 5, youtube_failed: 5,
  delivered: 6, video_comment: 6, done: 6,
};

/** What Tim does, by status (only where it is Tim's turn). */
const TODO: Record<string, string> = {
  scenario_tim_review: "장면(시나리오) 보고 승인하기",
  scenario_failed: "장면 만들기 실패 — 열어서 다시 하기",
  pictures_tim_review: "장면 그림 보고 [고객에게 보내기] (엉뚱한 것은 다시 그리기)",
  video_tim_review: "영상 보고 [고객에게 보내기]",
  video_failed: "영상 엮기 실패 — 열어서 확인",
  video_comment: "고객이 '다르게 나왔어요' — 읽고 고치기",
  youtube_failed: "영상 마무리 실패 — 다시 하기",
  hearing_failed: "받아쓰기 실패 — 열어서 확인",
  draft_failed: "초안 쓰기 실패 — 열어서 확인",
  check_failed: "점검 실패 — 열어서 확인",
  assets_ready: "영상 엮기 시작하기",
  scene_plan_tim: "장면 계획 확인 · 결제 표시",
  plan_tim_review: "기획서 확인하기",
  draft_tim_review: "초안 확인하기",
  revision_tim: "고객 의견 확인하기",
  scenario_revision_tim: "시나리오 의견 확인하기",
  scenario_approved: "시나리오 확정 — 다음 단계 열기",
  draft_pending: "초안 쓰기",
  done: "YouTube 올릴 것 승인하기",
};

export const agoText = (d: Date, now = Date.now()) => {
  const m = Math.max(0, Math.round((now - d.getTime()) / 60000));
  if (m < 1) return "방금";
  if (m < 60) return `${m}분째`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}시간째`;
  return `${Math.floor(h / 24)}일째`;
};

export async function adminBoard(only?: string) {
  const [projects, lastEvents, mac] = await Promise.all([
    db.project.findMany({
      where: only ? { id: only } : undefined,
      orderBy: { createdAt: "desc" },
      include: {
        participants: { where: { role: "subject" }, select: { name: true } },
        account: { select: { phone: true, name: true } },
        payment: { select: { amountCents: true, status: true } },
      },
    }),
    // when the story last moved (Tim's alerts and texts are not moves)
    db.event.groupBy({
      by: ["projectId"],
      _max: { createdAt: true },
      where: { ...(only ? { projectId: only } : {}), NOT: [{ type: { startsWith: "tim_alert" } }, { type: { startsWith: "text_" } }, { type: "pictures_viewed" }] },
    }),
    macState(),
  ]);
  const moved = new Map(lastEvents.map((e) => [e.projectId, e._max.createdAt]));

  const rows: BoardRow[] = [];
  for (const p of projects) {
    const kind: BoardRow["kind"] = /^TF/.test(p.code) ? "test" : p.making === "v4" && p.flow !== "v1" ? "now" : "old";
    const base = STATUS[p.status]?.next ?? "wait";
    let next: Next = base === "wait" ? "ai" : base;
    let todo: string | null = next === "tim" ? (TODO[p.status] ?? statusLabel(p.status)) : null;
    let note: string | null = null;
    let area: BoardRow["area"] = "make";
    let label = statusLabel(p.status);

    if (p.making === "v4") {
      if (p.status === "collecting_assets") {
        next = "ai";
        label = p.picturesOkAt ? "그림 확인됨 · 움직이는 장면과 내레이션 만드는 중" : "AI가 장면 그림 그리는 중";
        if (p.picturesOkAt) {
          const prog = await collectProgress(p.id);
          const missing = prog?.rows.filter((r) => r.narration === "waiting_tim").length ?? 0;
          if (missing) {
            // Tim 2026-12-11: with the key on the worker the first recording is automatic; after it, Tim approves
            const [tried, asked] = await Promise.all([
              db.event.count({ where: { projectId: p.id, type: { in: AUTO_EVENTS } } }),
              db.event.findMany({ where: { projectId: p.id, type: "narration_wanted" }, select: { detail: true } }),
            ]);
            const waiting = asked.some((a) => !(a.detail as { doneAt?: string } | null)?.doneAt);
            const v = voiceOf(p.voicePick);
            if (mac.typecast && (!tried || waiting)) {
              label = waiting ? "Tim 승인 · 성우 내레이션 녹음 중" : "그림 확인됨 · 성우 내레이션 자동 녹음 중";
            } else {
              next = "tim";
              label = "그림 확인됨 · 내레이션 기다림";
              todo = mac.typecast ? `내레이션 다시 녹음 승인하기 (${missing}장면)` : `내레이션 만들어 올리기 (${missing}장면)`;
              note = v ? `고객이 고른 목소리: ${v.name}${mac.typecast ? "" : ` · Typecast ${v.typecast}`}` : null;
            }
          }
        }
      }
      if (p.status === "delivered") {
        const open = p.deliveredAt && Date.now() - p.deliveredAt.getTime() < DIFFERENT_DAYS * 24 * HOUR;
        next = open ? "customer" : "end";
        label = open ? `완성 · 고객이 받아 가는 중 ('다르게 나왔어요' ${DIFFERENT_DAYS}일)` : "완성 · 끝";
      }
      if (p.status === "video_comment" && p.videoComment) {
        note = `“${p.videoComment}”`;
        // DEC-042 D5: the pictures were never opened → up to 3 scenes are fixed free, even "I don't like it"
        if (await db.event.count({ where: { projectId: p.id, type: "pictures_unseen" } }))
          note = `그림을 못 보고 자동 진행된 이야기 — 장면 ${UNSEEN_FREE_SCENES}개까지 무료로 고쳐 드리기 · ${note}`;
      }
      // DEC-042 D5: the pictures page not opened for 24 hours → Tim calls (the reminder text is on the list too)
      if (p.status === "pictures_review" && p.picturesAt && Date.now() - p.picturesAt.getTime() >= REMIND_HOURS * HOUR) {
        const seen = await db.event.count({ where: { projectId: p.id, type: "pictures_viewed", createdAt: { gte: p.picturesAt } } });
        if (!seen) {
          next = "tim";
          label = `고객이 장면 그림을 ${REMIND_HOURS}시간 넘게 안 열어 봄`;
          todo = "📞 전화 드리기 — 그림 문자를 보셨는지";
          area = "customer";
        }
      }
      // DEC-038 ②: the customer reads the script; after 24 hours Tim calls or texts them
      if (p.status === "reading") {
        next = "customer";
        const since = moved.get(p.id) ?? p.updatedAt;
        if (Date.now() - since.getTime() > 24 * HOUR) {
          next = "tim";
          todo = "대본 읽기 24시간 지남 — 고객에게 연락하기";
          area = "customer";
        }
      }
      // DEC-042 D2: the Mac worker cuts the recordings per scene in a minute or two; longer means it is off or failed
      if (p.status === "voice_cutting") {
        const since = moved.get(p.id) ?? p.updatedAt;
        if (Date.now() - since.getTime() > 30 * 60 * 1000) {
          next = "tim";
          todo = "목소리 나누기가 30분 넘게 멈춤 — Mac 일꾼(npm run worker)과 기록 확인";
        }
      }
      if (p.status === "collecting_assets" && p.videoKind === "talking") {
        label = p.picturesOkAt ? "그림 확인됨 · 립싱크(말하는 모습) 만드는 중" : "AI가 배경 그림 · 사람 카드 만드는 중";
        if (next === "tim" && todo?.startsWith("내레이션")) {
          next = "ai";
          todo = null;
          note = null;
        }
      }
    }
    if (p.status === "canceled" || p.status === "kept" || p.status === "erased") next = "end"; // over: nobody has to act
    if (kind !== "old") label = `${p.videoKind === "talking" ? "②" : "①"} ${p.targetSec / 60}분 · ${label}`;
    if (p.status === "video_approved" || p.status === "approved") next = "end";

    const since = moved.get(p.id) ?? p.updatedAt;
    const stuck = next === "ai" && Date.now() - since.getTime() > STUCK_HOURS * HOUR;
    const paid = p.payment?.status === "paid" ? p.payment.amountCents : p.paidAt ? 0 : null;
    rows.push({
      id: p.id,
      code: p.code,
      who: p.participants[0]?.name || p.account?.name || "이름 없음",
      phone: p.account?.phone ? showPhone(p.account.phone) : null,
      topic: p.topic ?? "",
      status: p.status,
      label,
      phase: kind === "old" ? -1 : (PHASE_OF[p.status] ?? (p.status === "collecting_assets" ? (p.picturesOkAt ? 5 : 3) : 0)),
      next,
      since,
      paidCents: paid,
      kind,
      todo,
      note,
      stuck,
      area,
    });
  }
  // Tim's list: the oldest first
  const timTodo = rows.filter((r) => r.kind === "now" && (r.todo || r.stuck)).sort((a, b) => a.since.getTime() - b.since.getTime());
  return { rows, timTodo };
}

/** One story's row (the admin story page shows its "지금 할 일" on top). */
export async function boardRow(projectId: string) {
  return (await adminBoard(projectId)).rows[0] ?? null;
}
