import { dbWhere, workerEnvFound } from "./workerEnv"; // must stay first: loads .env.worker before the DB client
import { db } from "../src/lib/db";
import { ACTIVE, runAiJobs } from "../src/lib/aiGen";
import { CLAIM_STALE_MS, renderAutoVideo } from "../src/lib/autoEdit";
import { warmUpPc } from "../src/lib/sceneFix";
import { exportPackage } from "../src/lib/collect";
import { usesBlob } from "../src/lib/storage";
import { writeBeat } from "../src/lib/workerBeat";
import { deletePhotoCopies, photoCopiesWanted } from "../src/lib/photoGone";
import { ERASE_GRACE_MS, eraseContent, eraseCopies, eraseCopiesWanted, eraseUnfinished } from "../src/lib/erase";
import { autoApproveTick } from "../src/lib/autoApprove";
import { picturesTick } from "../src/lib/pictures";
import { draftsTick } from "../src/lib/drafts";
import { timAlertTick } from "../src/lib/timAlert";
import { cutVoice } from "../src/lib/ownVoice";
import { prepareV4 } from "../src/lib/makeV4";
import { claimScenario, generateScenario, staleScenarios } from "../src/lib/scenario";
import { clipsTick } from "../src/lib/clips/tick";
import { autoNarrationTick } from "../src/lib/narrationAuto";

/**
 * Mac worker (사이트 올리기 계획 v1, 방법 A). The site runs on Vercel; this runs on the Mac
 * next to the Work drive, the relay to the RTX 5090, and ffmpeg. It looks at the DB every
 * 2 seconds and does what Vercel cannot:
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
 * Run with the production settings (DATABASE_URL of Neon, BLOB_READ_WRITE_TOKEN):
 *   npm run worker
 * Do not run it against the development DB while `npm run dev` is doing the same work.
 */

const rendering = new Set<string>();
const cutting = new Map<string, number>(); // project → when its voice cut was last tried (a failed one waits 10 minutes)
const preparing = new Map<string, number>(); // project → when prepareV4 was last tried here (0: running now)
const writing = new Map<string, number>(); // project → when its scenes began to be written again here
const WRITING_MAX_MS = 60 * 60 * 1000; // a run that has not ended by then is taken for stuck: the next claim (two at most) or the alert
const erasing = new Map<string, number>(); // "content:" or "copies:" + project → when the erase was last tried (a failed one waits 30 minutes)
const ERASE_RETRY_MS = 30 * 60 * 1000;
const PREP_STALE_MS = 15 * 60 * 1000;
const seen = new Set<string>();
const since = new Date(Date.now() - 30 * 60 * 1000); // notes left while the worker was off (30 min)
const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);

async function tick() {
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
  const voices = await db.project.findMany({ where: { status: "voice_cutting" }, select: { id: true, code: true } });
  for (const p of voices) {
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
  const stale = await db.project.findMany({
    where: { making: "v4", status: "scene_preparing", updatedAt: { lt: new Date(Date.now() - PREP_STALE_MS) } },
    select: { id: true, code: true },
  });
  for (const p of stale) {
    const tried = preparing.get(p.id);
    if (tried !== undefined && (tried === 0 || Date.now() - tried < 30 * 60 * 1000)) continue;
    preparing.set(p.id, 0);
    log(`장면 준비 다시 시작 ${p.code}`);
    void prepareV4(p.id)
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
  const due = (key: string) => Date.now() - (erasing.get(key) ?? 0) >= ERASE_RETRY_MS;
  for (const projectId of await eraseUnfinished(ERASE_GRACE_MS)) {
    if (!due(`content:${projectId}`)) continue;
    erasing.set(`content:${projectId}`, Date.now());
    await eraseContent(projectId)
      .then((ok) => log(ok ? `지우기 마저 끝 ${projectId}` : `지우기: 파일이 남음 ${projectId} (30분 뒤 다시)`))
      .catch((e) => log(`지우기 오류 ${projectId}: ${e instanceof Error ? e.message : e} (30분 뒤 다시)`));
  }
  const copies = await eraseCopiesWanted();
  // the rows first: while they are there, the AI jobs could still make new copies
  const unfinished = copies.length ? new Set(await eraseUnfinished()) : new Set<string>();
  for (const projectId of copies) {
    if (unfinished.has(projectId) || !due(`copies:${projectId}`)) continue;
    erasing.set(`copies:${projectId}`, Date.now());
    await eraseCopies(projectId)
      .then(() => log(`지운 이야기 사본 지움 ${projectId} (PC 일 보냄)`))
      .catch((e) => log(`지운 이야기 사본 지우기 오류 ${projectId}: ${e instanceof Error ? e.message : e} (30분 뒤 다시)`));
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
}

async function main() {
  log(`일꾼 시작 (DB: ${dbWhere()}, 파일: ${usesBlob() ? "Vercel Blob" : "Mac 디스크"}${workerEnvFound ? "" : ", .env.worker 없음 → 개발 DB"})`);
  let beat = 0;
  for (;;) {
    try {
      await tick();
    } catch (e) {
      log(`오류: ${e instanceof Error ? e.message : e}`); // DB or network hiccup: try again next tick
    }
    if (beat % 5 === 0) await writeBeat().catch(() => {}); // Vercel admin reads this (it cannot see the relay file)
    if (beat % 30 === 0)
      await autoApproveTick()
        .then(({ approved, remind }) => {
          if (approved.length) log(`7일 지나 자동 승인: ${approved.join(", ")}`);
          if (remind.length) log(`자동 승인 3일 전 문자 차례: ${remind.join(", ")}`);
        })
        .catch((e) => log(`자동 승인 오류: ${e instanceof Error ? e.message : e}`));
    if (beat % 30 === 0)
      await picturesTick()
        .then(({ approved, texted, reminded }) => {
          if (approved.length) log(`그림 확인 시간 지나 그대로 진행: ${approved.join(", ")}`);
          if (texted.length) log(`고친 그림 문자 차례: ${texted.join(", ")}`);
          if (reminded.length) log(`그림 아직 안 보심 · 다시 알림 문자 차례: ${reminded.join(", ")}`);
        })
        .catch((e) => log(`그림 확인 오류: ${e instanceof Error ? e.message : e}`));
    if (beat % 300 === 0)
      await draftsTick()
        .then(({ reminded, expired }) => {
          if (reminded.length) log(`쓰던 이야기 23일 · 알림 문자 차례: ${reminded.join(", ")}`);
          if (expired.length) log(`쓰던 이야기 30일 지나 정리: ${expired.join(", ")}`);
        })
        .catch((e) => log(`쓰던 이야기 정리 오류: ${e instanceof Error ? e.message : e}`));
    if (beat % 5 === 0)
      // Tim 2026-12-11: v4 성우 내레이션, the first recording by the Typecast API (before the alert to Tim)
      await autoNarrationTick()
        .then((made) => made.length && log(`성우 내레이션 자동 녹음: ${made.join(", ")}`))
        .catch((e) => log(`성우 내레이션 자동 녹음 오류: ${e instanceof Error ? e.message : e}`));
    if (beat % 5 === 0)
      await timAlertTick()
        .then((shown) => shown.length && log(`Tim 알림: ${shown.join(", ")}`))
        .catch((e) => log(`Tim 알림 오류: ${e instanceof Error ? e.message : e}`));
    if (++beat % 30 === 0) log("살아 있음");
    await new Promise((r) => setTimeout(r, 2000));
  }
}

void main();
