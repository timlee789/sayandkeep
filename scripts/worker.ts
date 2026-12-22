import { dbWhere, workerEnvFound } from "./workerEnv"; // must stay first: loads .env.worker before the DB client
import { db } from "../src/lib/db";
import { ACTIVE, runAiJobs } from "../src/lib/aiGen";
import { CLAIM_STALE_MS, renderAutoVideo } from "../src/lib/autoEdit";
import { warmUpPc } from "../src/lib/sceneFix";
import { exportPackage } from "../src/lib/collect";
import { usesBlob } from "../src/lib/storage";
import { writeBeat } from "../src/lib/workerBeat";
import { deletePhotoCopies, photoCopiesWanted } from "../src/lib/photoGone";
import { eraseTick } from "../src/lib/erase";
import { autoApproveTick } from "../src/lib/autoApprove";
import { picturesTick } from "../src/lib/pictures";
import { draftsTick } from "../src/lib/drafts";
import { relayTick, timAlertTick } from "../src/lib/timAlert";
import { cutVoice, voicesToCut } from "../src/lib/ownVoice";
import { prepareAgain, stalePreparations } from "../src/lib/makeV4";
import { claimScenario, generateScenario, staleScenarios } from "../src/lib/scenario";
import { clipsBusy, clipsTick } from "../src/lib/clips/tick";
import { autoNarrationTick } from "../src/lib/narrationAuto";
import { opsTick } from "../src/lib/ops/tick";
import { bellTopic, listenBell } from "../src/lib/bell";
import { dbWatch } from "../src/lib/dbDown";
import { pushPhone } from "../src/lib/notify";
import { rhythm, type Mode } from "../src/lib/rhythm";

/**
 * Mac worker (사이트 올리기 계획 v1, 방법 A). The site runs on Vercel; this runs on the Mac
 * next to the Work drive, the relay to the RTX 5090, and ffmpeg. It rests until the site rings
 * (lib/bell), then looks at the DB every 2 seconds until the work is done, and once an hour by itself (lib/rhythm).
 * It does what Vercel cannot:
 *   - AI picture / video / fix jobs (AiJob rows)            → runAiJobs (relay)
 *   - projects waiting in "video_rendering"                 → renderAutoVideo (ffmpeg)
 *   - projects waiting in "voice_cutting" (DEC-042 D2)      → cutVoice: the customer's recordings cut per scene (ffmpeg)
 *   - v4 scenes approved but still "scene_preparing" after 15 min (the site's prepare was cut off) → prepareV4
 *   - 7-step stories still "scenario_generating" after 20 min (the same cut) → the scenes again, at most twice, then Tim
 *   - "pc_warm_wanted" events (customer tapped 고칠 곳)      → wake the PC early
 *   - "export_wanted" events (admin: 제작 꾸러미 내보내기)   → write the package to Work
 *   - "photo_copies_wanted" (v4 photo deleted on Vercel)    → delete its copies on Work and the PC
 *   - stories the customer erased ([지우기])               → what the site could not finish, then the copies on this Mac, Work, its backup and the PC
 *   - v4 videos the customer has not answered for 7 days   → approved (once a minute)
 *   - v4 pictures not answered for 24 hours → approved; fixes not looked at → "고친 그림" text (once a minute)
 *   - v4 성우 narration: the first recording by the Typecast API (with TYPECAST_API_KEY; again only with Tim)
 *   - Tim's to-dos (texts to send, narration, video check) → a macOS notification (every 10 s)
 *   - DEC-050 ③ 영상 편집 (videoKind "clips")            → clipsTick: look, plan, drafts, voices, final, originals after 30 days
 *   - AI 운영실 (DEC-058)                                 → opsTick: the numbers of the day for the morning report (06:30), and Tim's alert when that report is ready
 * Run with the production settings (DATABASE_URL of Neon, BLOB_READ_WRITE_TOKEN):
 *   npm run worker
 * Do not run it against the development DB while `npm run dev` is doing the same work.
 */

const rendering = new Set<string>();
const cutting = new Map<string, number>(); // project → when its voice cut was last tried (a failed one waits 10 minutes)
const preparing = new Map<string, number>(); // project → when prepareV4 was last tried here (0: running now)
const writing = new Map<string, number>(); // project → when its scenes began to be written again here
const WRITING_MAX_MS = 60 * 60 * 1000; // a run that has not ended by then is taken for stuck: the next claim (two at most) or the alert
let erasedAt = 0; // when eraseTick last ran
const seen = new Set<string>();
const since = new Date(Date.now() - 30 * 60 * 1000); // notes left while the worker was off (30 min)
const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);

/** Work that is going on somewhere: the site may be cut off in the middle, and then the worker takes over (2c). A story
 *  that has not moved for 3 hours does not keep the DB awake; the hourly look still sees it. */
const GOING = ["scene_preparing", "scenario_generating", "video_rendering", "voice_cutting", "clips_looking", "edit_making", "final_making"];
const GOING_MS = 3 * 60 * 60 * 1000;

/** One look at everything. True while there is work, so that the worker does not rest. */
async function tick(): Promise<boolean> {
  // 1. AI jobs: runAiJobs keeps one loop per project and returns at once if one is running.
  const jobs = await db.aiJob.findMany({ where: { step: { in: ACTIVE } }, distinct: ["projectId"], select: { projectId: true } });
  for (const { projectId } of jobs) {
    void runAiJobs(projectId).catch((e) => log(`AI 일 오류 ${projectId}: ${e instanceof Error ? e.message : e}`));
  }

  // 2. Video renders (a failed render becomes "video_failed", so it is not tried again and again).
  // (one the site is rendering right now has a fresh claim: leave it)
  const renders = await db.project.findMany({
    where: {
      status: "video_rendering",
      OR: [{ renderClaimAt: null }, { renderClaimAt: { lt: new Date(Date.now() - CLAIM_STALE_MS) } }],
    },
    select: { id: true, code: true },
  });
  for (const p of renders) {
    if (rendering.has(p.id)) continue;
    rendering.add(p.id);
    log(`영상 엮기 시작 ${p.code}`);
    void renderAutoVideo(p.id)
      .then((r) => log(r && "busy" in r ? `영상 엮기는 사이트가 하는 중 ${p.code}` : `영상 엮기 끝 ${p.code}`))
      .catch((e) => log(`영상 엮기 오류 ${p.code}: ${e instanceof Error ? e.message : e}`))
      .finally(() => rendering.delete(p.id));
  }

  // 2b. DEC-042 D2: the customer's voice — 30-second readings and the first recording cut per scene.
  for (const p of await voicesToCut()) {
    const tried = cutting.get(p.id);
    if (tried !== undefined && (tried === 0 || Date.now() - tried < 10 * 60 * 1000)) continue;
    cutting.set(p.id, 0); // 0: running now
    log(`목소리 나누기 시작 ${p.code}`);
    void cutVoice(p.id)
      .then((r) => {
        cutting.delete(p.id);
        log(r ? `목소리 나누기 끝 ${p.code} (묶음 ${r.blocks}, 조각 ${r.pieces}, 처음 녹음 ${r.clips}, 못 찾음 ${r.missing}${r.left ? ` → 고객이 ${r.left}장면 읽기` : ""})` : `목소리 나누기 건너뜀 ${p.code}`);
      })
      .catch((e) => {
        cutting.set(p.id, Date.now());
        log(`목소리 나누기 오류 ${p.code}: ${e instanceof Error ? e.message : e} (10분 뒤 다시)`);
      });
  }

  // 2c. Tim 2026-12-06: 7-step scenes are approved by code and prepared at once on Vercel (lib/scenario.ts).
  // If that run was cut off (a time limit), the story stays in "scene_preparing": prepare it here.
  // prepareV4 moves the status on before it queues any picture, so nothing was spent on pictures yet.
  for (const p of await stalePreparations()) {
    const tried = preparing.get(p.id);
    if (tried !== undefined && (tried === 0 || Date.now() - tried < 30 * 60 * 1000)) continue;
    preparing.set(p.id, 0);
    log(`장면 준비 다시 시작 ${p.code}`);
    void prepareAgain(p.id)
      .then(() => log(`장면 준비 끝 ${p.code}`))
      .catch((e) => log(`장면 준비 오류 ${p.code}: ${e instanceof Error ? e.message : e} (30분 뒤 다시)`))
      .finally(() => preparing.set(p.id, Date.now()));
  }

  // 2c-1. The step before it, cut off the same way: the scenes are written again here (there is no time limit on the Mac).
  for (const p of await staleScenarios()) {
    if (Date.now() - (writing.get(p.id) ?? 0) < WRITING_MAX_MS) continue; // still running here, longer than 20 minutes: not cut off
    const got = await claimScenario(p.id); // atomic: one run only, at most twice per story
    if (got === "stopped") log(`장면 만들기가 두 번 다시 해도 안 끝남 ${p.code} → Tim에게 알림`);
    if (!got || got === "stopped") continue;
    const began = Date.now();
    writing.set(p.id, began);
    log(`장면 만들기 다시 시작 ${p.code}`);
    void generateScenario(p.id, got)
      .then(() => log(`장면 만들기 끝 ${p.code}`))
      .catch((e) => log(`장면 만들기 오류 ${p.code}: ${e instanceof Error ? e.message : e}`))
      .finally(() => writing.get(p.id) === began && writing.delete(p.id)); // not the mark of a later run
  }

  // 2d. DEC-050 ③ 영상 편집
  await clipsTick(log);

  // 3. The customer's photo was deleted on Vercel: its copies on the Work drive and the PC go too.
  for (const projectId of await photoCopiesWanted()) {
    if (seen.has(`photo:${projectId}`)) continue;
    seen.add(`photo:${projectId}`);
    await deletePhotoCopies(projectId)
      .then((g) => log(`사진 사본 지움 ${projectId} (Work ${g.length}개, PC 일 보냄)`))
      .catch((e) => {
        seen.delete(`photo:${projectId}`);
        log(`사진 사본 지우기 오류 ${projectId}: ${e instanceof Error ? e.message : e}`);
      });
  }

  // 3b. The customer erased a story: finish what the site could not, then its copies on this Mac, Work, its backup and the PC.
  // (once a minute: it looks through every erased story for words that came back)
  if (Date.now() - erasedAt >= 60_000) {
    erasedAt = Date.now();
    await eraseTick(log);
  }

  // 4. Notes from the site.
  const notes = await db.event.findMany({
    where: { type: { in: ["pc_warm_wanted", "export_wanted"] }, createdAt: { gt: since } },
    orderBy: { createdAt: "asc" },
    include: { project: { select: { id: true, code: true, aiProvider: true } } },
  });
  for (const n of notes) {
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    if (n.type === "pc_warm_wanted") {
      log(`PC 미리 깨우기 ${n.project.code}`);
      await warmUpPc(n.project).catch(() => {});
      continue;
    }
    // export_wanted: skip when it was already done after this note (worker restarted).
    const done = await db.event.findFirst({ where: { projectId: n.projectId, type: "package_exported", createdAt: { gt: n.createdAt } } });
    if (done) continue;
    try {
      const name = String((n.detail as { name?: string } | null)?.name ?? "");
      const { dir, files } = await exportPackage(n.projectId, name);
      await db.project.update({ where: { id: n.projectId }, data: { exportedTo: dir } });
      await db.event.create({ data: { projectId: n.projectId, type: "package_exported", detail: { dir, files } } });
      log(`꾸러미 내보냄 ${n.project.code} → ${dir}`);
    } catch (e) {
      await db.event.create({ data: { projectId: n.projectId, type: "package_export_failed", detail: { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" } } });
      log(`꾸러미 오류 ${n.project.code}: ${e instanceof Error ? e.message : e}`);
    }
  }

  const running = [cutting, preparing].some((m) => [...m.values()].includes(0));
  if (jobs.length || rendering.size || writing.size || running || clipsBusy()) return true;
  return (await db.project.count({ where: { status: { in: GOING }, erasedAt: null, canceledAt: null, updatedAt: { gt: new Date(Date.now() - GOING_MS) } } })) > 0;
}

async function main() {
  log(`일꾼 시작 (DB: ${dbWhere()}, 파일: ${usesBlob() ? "Vercel Blob" : "Mac 디스크"}${workerEnvFound ? "" : ", .env.worker 없음 → 개발 DB"})`);
  if (!bellTopic()) log("NTFY_TOPIC이 없어 초인종을 못 들음: 쉬지 않고 30초마다 확인");
  const when = rhythm(Date.now());
  const watch = dbWatch((title, message) => pushPhone(title, message, { urgent: true }));
  let wake = () => {};
  const nap = (ms: number) =>
    new Promise<void>((r) => {
      const t = setTimeout(r, ms);
      wake = () => (clearTimeout(t), r());
    });
  const bell = listenBell(bellTopic(), () => {
    when.ring(Date.now());
    wake();
  });
  const did = (m: string) => {
    when.busy(Date.now()); // what was done now may be followed by more
    log(m);
  };
  let was: Mode = "awake";
  let beat = 0;
  let beatAt = 0;
  let minuteAt = 0;
  let failures = 0;
  for (;;) {
    // every minute, resting or not: nothing here asks the DB unless there is something to say
    if (Date.now() - minuteAt >= 60_000) {
      minuteAt = Date.now();
      log("살아 있음");
      await opsTick(new Date())
        .then((d) => d.length && log(`운영실: ${d.join(", ")}`))
        .catch((e) => log(`운영실 오류: ${e instanceof Error ? e.message : e}`));
      await relayTick()
        .then((sent) => sent && log("Tim 알림: relay-down"))
        .catch((e) => log(`Tim 알림 오류: ${e instanceof Error ? e.message : e}`));
    }
    const mode = when.mode(Date.now(), bell.listening());
    if (mode !== was) {
      log({ awake: "일어남", rest: "할 일 없음, 초인종 기다림", sweep: "둘러보기", slow: "초인종에 연결 안 됨, 30초마다 확인" }[mode]);
      beat = 0; // everything below is looked at once after a rest
      was = mode;
    }
    if (mode === "rest") {
      await nap(Math.max(1000, minuteAt + 60_000 - Date.now()));
      continue;
    }
    try {
      if (await tick()) when.busy(Date.now());
      failures = 0;
      watch.ok();
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      log(`오류: ${m}`);
      if (await watch.failed(m)) log("Tim 알림: db-down");
      when.busy(Date.now()); // nothing was seen: no rest before a look gets through
      await nap(++failures < 5 ? 2000 : 30_000); // a hiccup: at once again; longer: not every 2 seconds
      continue;
    }
    if (Date.now() - beatAt >= 10_000) {
      beatAt = Date.now();
      await writeBeat().catch(() => {}); // Vercel admin reads this (it cannot see the relay file)
    }
    if (beat % 30 === 0)
      await autoApproveTick()
        .then(({ approved, remind }) => {
          if (approved.length) did(`7일 지나 자동 승인: ${approved.join(", ")}`);
          if (remind.length) log(`자동 승인 3일 전 문자 차례: ${remind.join(", ")}`);
        })
        .catch((e) => log(`자동 승인 오류: ${e instanceof Error ? e.message : e}`));
    if (beat % 30 === 0)
      await picturesTick()
        .then(({ approved, texted, reminded }) => {
          if (approved.length) did(`그림 확인 시간 지나 그대로 진행: ${approved.join(", ")}`);
          if (texted.length) did(`고친 그림 문자 차례: ${texted.join(", ")}`);
          if (reminded.length) log(`그림 아직 안 보심 · 다시 알림 문자 차례: ${reminded.join(", ")}`);
        })
        .catch((e) => log(`그림 확인 오류: ${e instanceof Error ? e.message : e}`));
    if (beat % 300 === 0)
      await draftsTick()
        .then(({ reminded, expired }) => {
          if (reminded.length) did(`쓰던 이야기 23일 · 알림 문자 차례: ${reminded.join(", ")}`);
          if (expired.length) did(`쓰던 이야기 30일 지나 정리: ${expired.join(", ")}`);
        })
        .catch((e) => log(`쓰던 이야기 정리 오류: ${e instanceof Error ? e.message : e}`));
    if (beat % 5 === 0)
      // Tim 2026-12-11: v4 성우 내레이션, the first recording by the Typecast API (before the alert to Tim)
      await autoNarrationTick()
        .then((made) => made.length && did(`성우 내레이션 자동 녹음: ${made.join(", ")}`))
        .catch((e) => log(`성우 내레이션 자동 녹음 오류: ${e instanceof Error ? e.message : e}`));
    if (beat % 5 === 0)
      await timAlertTick()
        .then((shown) => shown.length && log(`Tim 알림: ${shown.join(", ")}`))
        .catch((e) => log(`Tim 알림 오류: ${e instanceof Error ? e.message : e}`));
    beat++;
    when.looked(Date.now());
    if (mode !== "sweep") await nap(mode === "slow" ? 30_000 : 2000);
  }
}

void main();
