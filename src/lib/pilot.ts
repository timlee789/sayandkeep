import { db } from "./db";

/**
 * Week 6 pilot numbers (design v3 §9, v2 완료 조건 6, 이야기 안내 틀 v2 §9).
 * Prices are estimates for the dashboard only — check the price pages before
 * relying on them. Override with env if they change.
 */
const PRICE = {
  claudeInPerM: Number(process.env.PRICE_CLAUDE_IN_PER_MTOK ?? 4), // Claude Opus 5.5 input, USD / 1M tokens
  claudeOutPerM: Number(process.env.PRICE_CLAUDE_OUT_PER_MTOK ?? 20), // output
  sttPerMin: Number(process.env.PRICE_STT_PER_MIN ?? 0.006), // speech-to-text, USD / minute (estimate)
};

/** Things only Tim does. Gate sends are counted apart from fixes. */
const TIM_GATE = new Set(["plan_sent", "draft_sent", "scenario_sent", "paid_marked", "video_sent"]);
const TIM_FIX = new Set([
  "plan_edited",
  "plan_regenerated_by_tim",
  "transcript_edited",
  "guide_edited",
  "followup_dismissed",
  "followup_added_by_tim",
  "recheck_by_tim",
  "draft_requested_by_tim",
  "draft_edited_by_tim",
  "reopened_collecting",
  "scenario_requested_by_tim",
  "scenario_edited_by_tim",
  "scene_plan_edited_by_tim",
  "scene_prep_redone_by_tim",
  "scene_plan_reopened_by_tim",
  "asset_rejected_by_tim",
  "video_render_by_tim",
  "scene_length_by_tim",
  "ai_job_by_tim",
]);

const STAGE_NAME = ["", "1 말하기", "2 기획서", "3 더 들려주기", "4 확인", "5 이야기 글", "6 시나리오", "7 장면 상의", "8 자료 모으기"];
const DAY = 24 * 60 * 60 * 1000;

export type PilotRow = Awaited<ReturnType<typeof pilotRows>>[number];

export async function pilotRows(onlyPilot: boolean) {
  const projects = await db.project.findMany({
    where: onlyPilot ? { pilot: true } : {},
    orderBy: { createdAt: "asc" },
    include: {
      participants: { where: { role: "subject" } },
      tellings: true,
      messages: true,
      followUps: true,
      events: { orderBy: { createdAt: "asc" } },
      jobs: true,
      drafts: { include: { comments: true } },
      feedback: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  const now = Date.now();
  return projects.map((p) => {
    const approved = p.drafts.find((d) => d.status === "approved");
    const lastAt = p.events.at(-1)?.createdAt ?? p.updatedAt;
    const comments = p.drafts.flatMap((d) => d.comments);
    const customerChars =
      p.tellings.reduce((n, t) => n + (t.text?.length ?? 0), 0) +
      p.followUps.reduce((n, f) => n + (f.status === "answered" ? (f.answer?.length ?? 0) : 0), 0) +
      comments.reduce((n, c) => n + c.text.length, 0);
    const aiChars =
      p.messages.reduce((n, m) => n + m.text.length, 0) +
      p.followUps.filter((f) => f.status !== "exception").reduce((n, f) => n + f.text.length, 0);
    const inTok = p.jobs.reduce((n, j) => n + (j.inputTokens ?? 0), 0);
    const outTok = p.jobs.reduce((n, j) => n + (j.outputTokens ?? 0), 0);
    const sttMin = p.jobs.filter((j) => j.type === "transcribe" && j.status === "done").reduce((n, j) => n + (j.audioSeconds ?? 0), 0) / 60;
    const claudeUsd = (inTok * PRICE.claudeInPerM + outTok * PRICE.claudeOutPerM) / 1e6;
    const sttUsd = sttMin * PRICE.sttPerMin;
    const timGate = p.events.filter((e) => TIM_GATE.has(e.type)).length;
    const timFix = p.events.filter((e) => TIM_FIX.has(e.type)).length;
    const exceptions = p.followUps.filter((f) => f.status === "exception").length + comments.filter((c) => c.status === "to_tim" || (c.status === "done" && c.kind !== "wording")).length;
    const fb = p.feedback[0];
    return {
      id: p.id,
      code: p.code,
      name: p.participants[0]?.name ?? "",
      pilot: p.pilot,
      stage: p.stage,
      stageName: STAGE_NAME[p.stage] ?? String(p.stage),
      status: p.status,
      startedAt: p.createdAt,
      approvedAt: approved?.approvedAt ?? null,
      days: approved?.approvedAt ? Math.max(0, (approved.approvedAt.getTime() - p.createdAt.getTime()) / DAY) : null,
      idleDays: approved ? 0 : (now - lastAt.getTime()) / DAY,
      tellings: p.tellings.length,
      voiceMin: p.tellings.reduce((n, t) => n + (t.durationSec ?? 0), 0) / 60,
      customerChars,
      aiChars,
      talkRatio: aiChars ? customerChars / aiChars : null,
      helpCards: p.events.filter((e) => e.type === "help_card").length,
      scopeAsks: p.messages.filter((m) => m.kind === "scope_ask").length + p.followUps.filter((f) => f.kind === "scope" && f.status !== "exception").length,
      followUps: p.followUps.filter((f) => f.status !== "exception" && f.status !== "withdrawn").length,
      revisionRounds: p.events.filter((e) => e.type === "revision_sent" || e.type === "revision_over_limit").length,
      comments: comments.length,
      draftVersions: p.drafts.filter((d) => d.status !== "failed").length,
      timGate,
      timFix,
      exceptions,
      auto: Boolean(approved) && timFix === 0 && exceptions === 0,
      timMinutes: p.timMinutes,
      factErrors: p.factErrors,
      pilotNote: p.pilotNote,
      costUsd: claudeUsd + sttUsd,
      claudeUsd,
      sttUsd,
      feedback: fb ? { ease: fb.ease, hardest: fb.hardest, note: fb.note } : null,
    };
  });
}

export function summarize(rows: PilotRow[]) {
  const done = rows.filter((r) => r.approvedAt);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return {
    projects: rows.length,
    approved: done.length,
    autoRate: done.length ? done.filter((r) => r.auto).length / done.length : null,
    avgDays: avg(done.map((r) => r.days ?? 0)),
    avgTimMinutes: avg(rows.map((r) => r.timMinutes)),
    avgCost: avg(rows.map((r) => r.costUsd)),
    avgTalkRatio: avg(rows.filter((r) => r.talkRatio !== null).map((r) => r.talkRatio!)),
    stoppedAt: rows.filter((r) => !r.approvedAt && r.idleDays >= 3).map((r) => `${r.code} ${r.stageName}`),
  };
}

export const CSV_COLUMNS: [string, (r: PilotRow) => string | number | null][] = [
  ["코드", (r) => r.code],
  ["이름", (r) => r.name],
  ["시범", (r) => (r.pilot ? "예" : "")],
  ["단계", (r) => r.stageName],
  ["시작", (r) => r.startedAt.toISOString().slice(0, 10)],
  ["승인", (r) => r.approvedAt?.toISOString().slice(0, 10) ?? ""],
  ["걸린 날", (r) => (r.days === null ? "" : r.days.toFixed(1))],
  ["쉬고 있는 날", (r) => r.idleDays.toFixed(1)],
  ["이야기 수", (r) => r.tellings],
  ["목소리 분", (r) => r.voiceMin.toFixed(1)],
  ["고객:AI 글자 비율", (r) => (r.talkRatio === null ? "" : r.talkRatio.toFixed(1))],
  ["도움 카드", (r) => r.helpCards],
  ["범위 질문", (r) => r.scopeAsks],
  ["보완 요청", (r) => r.followUps],
  ["수정 요청 번", (r) => r.revisionRounds],
  ["고객 의견 수", (r) => r.comments],
  ["초안 버전", (r) => r.draftVersions],
  ["Tim 보내기", (r) => r.timGate],
  ["Tim 손댄 횟수", (r) => r.timFix],
  ["Tim 결정 필요", (r) => r.exceptions],
  ["자동으로 승인까지", (r) => (r.approvedAt ? (r.auto ? "예" : "아니오") : "")],
  ["Tim 분", (r) => r.timMinutes],
  ["사실 오류", (r) => r.factErrors],
  ["비용 USD(추정)", (r) => r.costUsd.toFixed(3)],
  ["쉬웠나요(1~3)", (r) => r.feedback?.ease ?? ""],
  ["어려웠던 것", (r) => r.feedback?.hardest ?? ""],
  ["고객 한마디", (r) => r.feedback?.note ?? ""],
  ["Tim 메모", (r) => r.pilotNote],
];

/** Tim 2026-12-12: invited pilot customers (Account.pilotFree), from the link to the family. */
export async function pilotFunnel() {
  const [invites, opened] = await Promise.all([db.invite.count(), db.invite.count({ where: { opens: { gt: 0 } } })]);
  const projects = await db.project.findMany({ where: { account: { pilotFree: true } }, select: { id: true, paidAt: true, deliveredAt: true } });
  const ids = projects.map((p) => p.id);
  const count = (type: string) => db.event.count({ where: { projectId: { in: ids }, type } });
  const stories = async (type: string) => (await db.event.findMany({ where: { projectId: { in: ids }, type }, distinct: ["projectId"], select: { projectId: true } })).length;
  const [opened_video, downloaded, youtube, familyVisit, familyWants, freeFixes] = await Promise.all([
    stories("video_opened"),
    stories("video_downloaded"),
    stories("youtube_link"),
    stories("family_visit"),
    count("family_wants"),
    count("extra_free"),
  ]);
  return {
    invites,
    opened,
    started: projects.length,
    making: projects.filter((p) => p.paidAt).length,
    delivered: projects.filter((p) => p.deliveredAt).length,
    opened_video,
    downloaded,
    youtube,
    familyVisit,
    familyWants,
    freeFixes,
  };
}
