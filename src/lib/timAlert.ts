import { execFile } from "node:child_process";
import { db } from "./db";
import { logEvent } from "./flow";
import { TEXT_LABEL, type TextKind } from "./texts";
import { collectProgress } from "./collect";
import { pushOnce, pushPhone } from "./notify";
import { relayAlive } from "./relay";
import { ACTIVE } from "./aiGen";
import { eraseLate } from "./erase";
import { photosLate } from "./photoGone";

/**
 * Tim 2026-12-04: "AI가 문자 보낼 시점에 나한테 이메일 혹은 warning sign 같은 걸 보내 주어야 합니다."
 * The Mac worker shows a macOS notification (with a sound) once for each:
 *   - a text to send (TextTodo due)                          → admin "📱 문자 보낼 차례"
 *   - the pictures were approved and the narration is missing → Typecast, with the voice the customer picked
 *     (with TYPECAST_API_KEY: only when the one automatic recording could not make it all)
 *   - a finished video waiting for Tim's check               → admin [고객에게 보내기]
 *   - something stopped: money for an erased story (Tim refunds it), an erase not finished after 24 hours, the preparing,
 *     the voice cutting or the video edit failed (brokenAlerts)
 *   - a 7-step story's scenes could not be made (paid, nothing goes on) → admin: make them again
 *   - the customer said the video came out different (3 days) → read it and fix
 * Email is not sent yet (it needs a mail account on this Mac or a mail service — Tim decides).
 */

export function notifyMac(title: string, body: string) {
  // Tim 2026-12-12: the same alert on Tim's phone (ntfy), when NTFY_TOPIC is set
  void pushPhone(title, body);
  if (process.platform !== "darwin") return Promise.resolve(false);
  const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const script = `display notification "${q(body)}" with title "SayAndKeep" subtitle "${q(title)}" sound name "Glass"`;
  return new Promise<boolean>((resolve) => execFile("osascript", ["-e", script], (err) => resolve(!err)));
}

async function once(projectId: string, type: string, since?: Date | null) {
  const seen = await db.event.findFirst({ where: { projectId, type, ...(since ? { createdAt: { gt: since } } : {}) }, select: { id: true } });
  if (seen) return false;
  await logEvent(projectId, type);
  return true;
}

/** Where something stopped and only Tim can go on: once each. notify and only: for tests. */
export async function brokenAlerts(notify: (title: string, body: string) => unknown = notifyMac, only?: string[]) {
  const shown: string[] = [];
  const mine = only ? { id: { in: only } } : {};
  // money that came in for a story the customer had erased: one alert for each payment (never refunded by itself)
  const money = await db.event.findMany({
    where: { type: { in: ["paid_after_erase", "tim_alert_refund"] }, project: mine },
    orderBy: { createdAt: "asc" },
    select: { projectId: true, type: true, detail: true, project: { select: { code: true } } },
  });
  for (const id of new Set(money.map((e) => e.projectId))) {
    const of = money.filter((e) => e.projectId === id);
    const told = of.filter((e) => e.type === "tim_alert_refund").length;
    for (const e of of.filter((x) => x.type === "paid_after_erase").slice(told)) {
      await logEvent(id, "tim_alert_refund");
      const cents = (e.detail as { cents?: number } | null)?.cents ?? 0;
      await notify(`💳 지운 이야기에 결제가 들어왔어요 · ${e.project.code}`, `$${(cents / 100).toFixed(2)} — Stripe에서 직접 돌려 드려 주세요. 영상은 만들지 않아요.`);
      shown.push(`refund:${e.project.code}`);
    }
  }
  // an erase still not finished after 24 hours (the worker goes on trying)
  const late = await db.project.findMany({ where: { id: { in: (await eraseLate()).filter((id) => !only || only.includes(id)) } }, select: { id: true, code: true } });
  for (const p of late)
    if (await once(p.id, "tim_alert_erase")) {
      await notify(`⚠️ 지우기가 끝나지 않았어요 · ${p.code}`, "24시간이 지났는데 아직 남은 파일이 있어요. 저장소와 Work 드라이브, 백업 드라이브를 확인해 주세요.");
      shown.push(`erase:${p.code}`);
    }
  // a paid story that stopped: the worker's log was the only place that said so
  const STOPPED = [
    // prepareV4 moves the status on before it queues the pictures: a failure there leaves the story in one of the next ones
    { status: ["scene_preparing", "reading", "voice_cutting", "collecting_assets"], failed: "prepare_failed", mark: "tim_alert_prepare", title: "장면 준비가 멈췄어요" },
    { status: ["voice_cutting"], failed: "voice_cut_failed", mark: "tim_alert_voice", title: "목소리 나누기가 멈췄어요" },
    { status: ["video_failed"], failed: "video_failed", mark: "tim_alert_video_failed", title: "영상 엮기가 멈췄어요" },
  ];
  for (const x of STOPPED) {
    const ps = await db.project.findMany({
      where: { ...mine, status: { in: x.status }, erasedAt: null, canceledAt: null, events: { some: { type: x.failed } } },
      select: { id: true, code: true, events: { where: { type: { in: [x.failed, "making_started", "reading_done"] } }, orderBy: { createdAt: "desc" }, select: { type: true, createdAt: true } }, aiJobs: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } } },
    });
    for (const p of ps) {
      const failures = p.events.filter((e) => e.type === x.failed); // newest first
      // the voice cutting is tried again every 10 minutes and fails anew each time: the first failure of this go
      const go = x.failed === "voice_cut_failed" ? p.events.find((e) => e.type !== x.failed)?.createdAt : null;
      const at = x.failed === "voice_cut_failed" ? failures.filter((e) => !go || e.createdAt > go).at(-1) : failures[0];
      // prepared again, or its pictures queued by hand, after that failure: the story goes on
      if (at && x.failed === "prepare_failed" && (p.events.some((e) => e.type === "making_started" && e.createdAt > at.createdAt) || (p.aiJobs[0] && p.aiJobs[0].createdAt > at.createdAt))) continue;
      if (at && (await once(p.id, x.mark, new Date(at.createdAt.getTime() - 1)))) {
        await notify(`⚠️ ${x.title} · ${p.code}`, "관리 화면에서 까닭을 보시고 고쳐 주세요.");
        shown.push(`${x.failed}:${p.code}`);
      }
    }
  }
  return shown;
}

/**
 * The photos of a finished video, a day after they should have been gone (the worker goes on trying). Apart from
 * timAlertTick: the worker asks this only about every 10 minutes, after photoTick. notify and only: for tests.
 */
export async function photoAlerts(notify: (title: string, body: string) => unknown = notifyMac, only?: string[]): Promise<string[]> {
  const shown: string[] = [];
  const late = (await photosLate()).filter((id) => !only || only.includes(id));
  if (!late.length) return shown;
  for (const p of await db.project.findMany({ where: { id: { in: late } }, select: { id: true, code: true } }))
    if (await once(p.id, "tim_alert_photos")) {
      await notify(`⚠️ 사진 지우기가 늦어요 · ${p.code}`, "지울 날이 하루 넘게 지났는데 아직 남은 사진이 있어요. 저장소와 Work 드라이브, 백업 드라이브를 확인해 주세요.");
      shown.push(`photos:${p.code}`);
    }
  return shown;
}

export async function timAlertTick() {
  const shown: string[] = await brokenAlerts();
  // 1. texts
  const texts = await db.textTodo.findMany({ where: { status: "due", alertedAt: null }, include: { project: { select: { code: true } } } });
  for (const t of texts) {
    await notifyMac(`📱 문자 보낼 차례 · ${t.project.code}`, `${TEXT_LABEL[t.kind as TextKind] ?? t.kind} — 관리 화면 맨 위에서 복사해 보내 주세요.`);
    await db.textTodo.update({ where: { id: t.id }, data: { alertedAt: new Date() } });
    shown.push(`text:${t.project.code}`);
  }
  // 2. narration after the pictures were approved
  const making = await db.project.findMany({ where: { making: "v4", status: "collecting_assets", picturesOkAt: { not: null } }, select: { id: true, code: true, picturesOkAt: true, voicePick: true } });
  for (const p of making) {
    const prog = await collectProgress(p.id);
    if (!prog?.rows.some((r) => r.narration === "waiting_tim")) continue;
    // Tim 2026-12-11: the first recording is made by the Typecast API (narrationAuto); Tim hears only when it
    // could not be made, or when there is no key
    const { typecastReady } = await import("./typecast");
    const { autoNarrationTried } = await import("./narrationAuto");
    const auto = typecastReady();
    if (auto && !(await autoNarrationTried(p.id))) continue;
    if (await once(p.id, "tim_alert_narration", p.picturesOkAt)) {
      const { voiceOf } = await import("./voices");
      const v = voiceOf(p.voicePick);
      await notifyMac(
        `🎙 내레이션 ${auto ? "다시 녹음 승인" : "만들 차례"} · ${p.code}`,
        auto
          ? "자동 녹음이 다 되지 않았어요. 관리 화면에서 [Typecast로 녹음하기]를 눌러 주세요."
          : `그림이 확인됐어요. Typecast로 내레이션을 만들어 올려 주세요${v ? ` (목소리: ${v.name} · ${v.typecast})` : ""}.`,
      );
      shown.push(`narration:${p.code}`);
    }
  }
  // 3. a finished video to check
  const videos = await db.project.findMany({ where: { making: "v4", status: "video_tim_review" }, select: { id: true, code: true, updatedAt: true } });
  for (const p of videos) {
    const rendered = await db.event.findFirst({ where: { projectId: p.id, type: { in: ["video_rendered", "auto_video_done"] } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (await once(p.id, "tim_alert_video", rendered?.createdAt ?? null)) {
      await notifyMac(`🎬 영상 확인할 차례 · ${p.code}`, "영상을 보시고 [고객에게 보내기]를 눌러 주세요. 그러면 받아 가기 문자가 목록에 생겨요.");
      shown.push(`video:${p.code}`);
    }
  }
  // 4. "다르게 나왔어요" from the customer
  const said = await db.project.findMany({ where: { making: "v4", status: "video_comment" }, select: { id: true, code: true } });
  for (const p of said) {
    const at = await db.event.findFirst({ where: { projectId: p.id, type: "video_different" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (!at) continue;
    if (await once(p.id, "tim_alert_different", at.createdAt)) {
      await notifyMac(`⚠️ 다르게 나왔대요 · ${p.code}`, "고객이 확인한 것과 다른 곳을 말씀하셨어요. 관리 화면에서 읽어 봐 주세요.");
      shown.push(`different:${p.code}`);
    }
  }
  // 5. DEC-050 ③ 영상 편집: something broke, or the customer wrote about the finished video
  const clips = await db.project.findMany({ where: { videoKind: "clips", status: { in: ["clips_failed", "clips_comment"] } }, select: { id: true, code: true, status: true } });
  for (const p of clips) {
    const failed = p.status === "clips_failed";
    const at = await db.event.findFirst({ where: { projectId: p.id, type: failed ? "clips_failed" : "clips_final_comment" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (await once(p.id, failed ? "tim_alert_clips_failed" : "tim_alert_clips_comment", at?.createdAt ?? null)) {
      await notifyMac(
        failed ? `⚠️ 영상 편집이 멈췄어요 · ${p.code}` : `💬 영상 편집 고객 말씀 · ${p.code}`,
        failed ? "관리 화면에서 오류를 보시고 [다시 하기]를 눌러 주세요." : "완성본에 대해 말씀하셨어요. 관리 화면에서 읽어 봐 주세요.",
      );
      shown.push(`clips:${p.code}`);
    }
  }
  // 6. Tim 2026-12-12: the scene pictures are all drawn → Tim looks first (24 hours promised to the customer)
  const pics = await db.project.findMany({ where: { status: "pictures_tim_review" }, select: { id: true, code: true } });
  for (const p of pics) {
    const at = await db.event.findFirst({ where: { projectId: p.id, type: "pictures_to_tim" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (await once(p.id, "tim_alert_pictures", at?.createdAt ?? null)) {
      await notifyMac(`🖼 장면 그림 확인할 차례 · ${p.code}`, "그림을 보시고 엉뚱한 것은 다시 그린 뒤 [고객에게 보내기]를 눌러 주세요. 손님께 24시간 안에 보낸다고 했어요.");
      shown.push(`pictures:${p.code}`);
    }
  }
  // 6b. a 7-step story whose scenes could not be made (also after the worker's two restarts, lib/scenario claimScenario)
  const noScenes = await db.project.findMany({ where: { steps7: true, status: "scenario_failed", erasedAt: null, canceledAt: null }, select: { id: true, code: true } });
  for (const p of noScenes) {
    const at = await db.event.findFirst({ where: { projectId: p.id, type: { in: ["scenario_failed", "content_refused"] } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (await once(p.id, "tim_alert_scenario", at?.createdAt ?? null)) {
      await notifyMac(`⚠️ 장면 만들기가 멈췄어요 · ${p.code}`, "관리 화면에서 까닭을 보시고 장면을 다시 만들어 주세요.");
      shown.push(`scenario:${p.code}`);
    }
  }
  // 7. Tim 2026-12-12: AI work stuck for 30 minutes (the RTX 5090 PC asleep or off, T13)
  // (per story, the newest move among its waiting jobs: the jobs of one story run one after another)
  const groups = await db.aiJob.groupBy({ by: ["projectId"], where: { step: { in: ACTIVE } }, _max: { updatedAt: true } });
  for (const g of groups) {
    const last = g._max.updatedAt;
    if (!last || Date.now() - last.getTime() < STUCK_MIN * 60_000) continue;
    const code = (await db.project.findUnique({ where: { id: g.projectId }, select: { code: true } }))?.code ?? "?";
    if (await pushOnce(`ai-stuck:${g.projectId}:${last.toISOString()}`, `⚠️ 그림·영상 만들기가 멈췄어요 · ${code}`, `${STUCK_MIN}분 넘게 진행이 없어요. 5090 PC가 잠들었거나 꺼졌을 수 있어요.`, { urgent: true })) {
      shown.push(`stuck:${code}`);
    }
  }
  return shown;
}

const STUCK_MIN = 30;
let relayDownSince: number | null = null;
let relayTold = false;

/** The relay to the PC stopped for 5 minutes. It reads a file on the Mac, so it goes on while the worker rests: the DB is
 *  asked only for the one alert. */
export async function relayTick(alive: () => Promise<boolean> = relayAlive, now = Date.now()) {
  if (await alive()) {
    relayDownSince = null;
    relayTold = false;
    return false;
  }
  relayDownSince ??= now;
  if (relayTold || now - relayDownSince <= 5 * 60_000) return false;
  const key = `relay-down:${new Date(relayDownSince).toISOString().slice(0, 16)}`;
  const sent = await pushOnce(key, "⚠️ PC 중계가 멈췄어요", "5분째 중계 신호가 없어요. Mac의 중계(com.tim.claude_relay)와 5090 PC를 확인해 주세요.", { urgent: true });
  relayTold = sent || !!(await db.notice.findUnique({ where: { key } })); // the DB was away: again in a minute
  return sent;
}
