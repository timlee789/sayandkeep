import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as keep/series.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("erase.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { db } from "./db";
import { createStory } from "./customer";
import { logEvent } from "./flow";
import { ownVoicePossible } from "./reader";
import { fileInfo, localPath, saveFile } from "./storage";
import { keepEditText } from "./keep/access";
import { KEPT } from "./keep/rules";
import { keepInfo, keepKey, keepPut } from "./keep/store";
import { keepUsage, makeKeepPdf, registerKeepVoice, startKeep } from "./keep/story";
import { keepToVideo } from "./keep/toVideo";
import * as eraseLib from "./erase";
import { eraseContent, eraseCopies as eraseCopiesNow, eraseCopiesWanted, eraseStory, eraseUnfinished, removeStored } from "./erase";
import { deletePhotoCopies } from "./photoGone";
import { WORK } from "./relay";
import { backupInPs, deleteBackupCopies, deletePcCopies, deleteWorkCopies, isBackupRunning, realDriveRefused } from "./storyCopies";

// Every file goes to a throw-away folder: no R2, no Blob.
const dir = mkdtempSync(path.join(os.tmpdir(), "erase-test-"));
process.env.UPLOAD_DIR = dir;
process.env.FILE_CACHE_DIR = path.join(dir, "_cache");
process.env.CLIPS_WORK_DIR = path.join(dir, "_clips");
process.env.WORK_ROOT = path.join(dir, "_work"); // the Work drive, with the relay's and the PC's job folders
process.env.WORK_BACKUP_ROOT = path.join(dir, "_backup"); // never the real backup drive
if (!WORK().startsWith(os.tmpdir())) throw new Error("erase.test: the Work drive must be a temp folder");
delete process.env.R2_KEEP_ACCESS_KEY_ID;
delete process.env.R2_KEEP_SECRET_ACCESS_KEY;
delete process.env.R2_ACCESS_KEY_ID;
delete process.env.R2_SECRET_ACCESS_KEY;
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;
// no AI, speech-to-text, Stripe or alert call from here, whatever a step under test would do
for (const k of ["STRIPE_SECRET_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "ELEVENLABS_API_KEY", "TYPECAST_API_KEY", "STT_PROVIDER", "NTFY_TOPIC"]) delete process.env[k];
globalThis.fetch = (async (url: unknown) => {
  throw new Error(`erase.test: unexpected call: ${url}`);
}) as typeof fetch;
test.after(() => rm(dir, { recursive: true, force: true }));

const CANNOT = { message: "이 이야기를 지울 수 없어요." };

async function newAccount() {
  const phone = `+1555019${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(Date.now() % 1000).padStart(3, "0")}`;
  return db.account.create({ data: { phone, name: "erase test" } });
}

const there = async (key: string) => (key.startsWith("keep_") ? (await keepInfo(key)) !== null : (await fileInfo(key)) !== null);

/** A keep part with two recordings, an approved text with a comment, a PDF and some events. `kept: false` = still being told. */
async function keptPart(o: { kept?: boolean } = {}) {
  const a = await newAccount();
  await startKeep(a.id, undefined, "story");
  const p = await db.project.findFirstOrThrow({ where: { accountId: a.id }, include: { participants: true } });
  const sub = p.participants[0];
  const keys: string[] = [];
  const tellings = [];
  for (const i of [0, 1]) {
    const key = keepKey(p.id, "audio/mp4");
    await keepPut(key, new Uint8Array(40).fill(5 + i), "audio/mp4");
    keys.push(key);
    tellings.push(
      await db.telling.create({
        data: { projectId: p.id, participantId: sub.id, kind: "voice", part: "story", audioPath: key, audioMime: "audio/mp4", durationSec: 60, text: `말씀 ${i}`, transcribed: true },
      }),
    );
  }
  const pdf = keepKey(p.id, "application/pdf");
  await keepPut(pdf, new Uint8Array(20).fill(1), "application/pdf");
  keys.push(pdf);
  const draft = await db.draft.create({
    data: {
      projectId: p.id, version: 1, status: "approved", kind: "own", title: "바닷가 집", createdBy: "ai", checks: [], approvedAt: new Date(),
      paragraphs: { create: [{ order: 0, text: "어릴 때 우리 집은 바닷가에 있었어요.", sources: tellings.map((t) => t.id), showingIds: [] }] },
    },
  });
  await db.draftComment.create({ data: { draftId: draft.id, text: "엄마 이름은 순자" } });
  await logEvent(p.id, "telling", { tellingId: tellings[0].id });
  if (o.kept !== false) {
    await db.project.update({ where: { id: p.id }, data: { status: KEPT, keptAt: new Date(), topic: "바닷가 집", keepPdfKey: pdf } });
  } else {
    await db.project.update({ where: { id: p.id }, data: { topic: "바닷가 집" } });
  }
  return { account: a, id: p.id, participantId: sub.id, keys };
}

test("erases a kept part: no tellings, drafts, participants; topic and keepPdfKey null; status \"erased\"; erasedAt set; story_erased logged", async () => {
  const { account, id, keys } = await keptPart();
  for (const k of keys) assert.equal(await there(k), true);
  assert.equal((await db.project.findUniqueOrThrow({ where: { id } })).wantVideo, "story");
  assert.deepEqual(await eraseStory(account.id, id, "keep"), { erased: [id] });
  const p = await db.project.findUniqueOrThrow({ where: { id } });
  assert.equal(p.status, "erased");
  assert.ok(p.erasedAt);
  assert.ok(p.hiddenAt);
  assert.equal(p.topic, null);
  assert.equal(p.keepPdfKey, null);
  assert.equal(p.wantVideo, null);
  assert.equal(p.pilotNote, "");
  assert.equal(p.accountId, account.id);
  assert.equal(p.service, "keep");
  assert.equal(await db.telling.count({ where: { projectId: id } }), 0);
  assert.equal(await db.draft.count({ where: { projectId: id } }), 0);
  assert.equal(await db.participant.count({ where: { projectId: id } }), 0);
  assert.equal(await db.projectGuide.count({ where: { projectId: id } }), 0);
  for (const k of keys) assert.equal(await there(k), false, "file deleted");
  const done = await db.event.findMany({ where: { projectId: id, type: "story_erased" } });
  assert.equal(done.length, 1);
  assert.deepEqual(done[0].detail, { files: 3 });
});

test("keepUsage is the same before and after erasing part 1", async () => {
  const { account, id } = await keptPart();
  const before = await keepUsage(account.id);
  assert.equal(before.used, 1);
  await eraseStory(account.id, id, "keep");
  assert.deepEqual(await keepUsage(account.id), before);
  assert.equal(await db.project.count({ where: { id } }), 1);
});

test("keeps Payment and Job rows; Job.error becomes null", async () => {
  const { account, id } = await keptPart();
  const pay = await db.payment.create({ data: { accountId: account.id, projectId: id, amountCents: 900, status: "paid", paidAt: new Date() } });
  const job = await db.job.create({ data: { projectId: id, type: "stt", key: `erase-test:${id}`, status: "failed", error: "엄마 이름이 들어간 오류" } });
  await eraseStory(account.id, id, "keep");
  const pay2 = await db.payment.findUniqueOrThrow({ where: { id: pay.id } });
  assert.equal(pay2.projectId, id);
  assert.equal(pay2.amountCents, 900);
  const job2 = await db.job.findUniqueOrThrow({ where: { id: job.id } });
  assert.equal(job2.error, null);
  assert.equal(job2.status, "failed");
});

test("erases unpaid copies made from the part, leaves a paid copy untouched", async () => {
  const { account, id } = await keptPart();
  assert.ok("link" in (await keepToVideo(account.id, id, "story", "f")));
  const paid = await db.project.findFirstOrThrow({ where: { keepFromId: id, service: "story" } });
  await db.project.update({ where: { id: paid.id }, data: { paidAt: new Date() } });
  assert.ok("link" in (await keepToVideo(account.id, id, "talk", null)));
  const unpaid = await db.project.findFirstOrThrow({ where: { keepFromId: id, service: "talk" } });
  const unpaidKeys = (await db.telling.findMany({ where: { projectId: unpaid.id } })).map((t) => t.audioPath!);
  const paidKeys = (await db.telling.findMany({ where: { projectId: paid.id } })).map((t) => t.audioPath!);
  assert.equal(unpaidKeys.length, 2);

  assert.deepEqual(await eraseStory(account.id, id, "keep"), { erased: [id, unpaid.id] });

  const u = await db.project.findUniqueOrThrow({ where: { id: unpaid.id } });
  assert.equal(u.status, "erased");
  assert.ok(u.erasedAt);
  assert.ok(u.stoppedAt);
  assert.equal(u.topic, null);
  assert.equal(await db.telling.count({ where: { projectId: unpaid.id } }), 0);
  for (const k of unpaidKeys) assert.equal(await there(k), false);
  assert.equal(await db.event.count({ where: { projectId: unpaid.id, type: "erase_copies_wanted" } }), 1);

  const pc = await db.project.findUniqueOrThrow({ where: { id: paid.id } });
  assert.equal(pc.erasedAt, null);
  assert.notEqual(pc.status, "erased");
  assert.equal(pc.topic, "바닷가 집");
  assert.equal(await db.telling.count({ where: { projectId: paid.id } }), 2);
  for (const k of paidKeys) assert.equal(await there(k), true);
});

test("refuses another account's story", async () => {
  const { id } = await keptPart();
  const other = await newAccount();
  await assert.rejects(eraseStory(other.id, id, "keep"), CANNOT);
  await assert.rejects(eraseStory(other.id, id, "my"), CANNOT);
  const p = await db.project.findUniqueOrThrow({ where: { id } });
  assert.equal(p.erasedAt, null);
  assert.equal(p.topic, "바닷가 집");
});

test("refuses a paid video story on \"my\" while its money can still be given back (hideStory cancels it first)", async () => {
  const a = await newAccount();
  const v = await createStory(a.id, { topic: "결혼식", paidAt: new Date() });
  await assert.rejects(eraseStory(a.id, v.id, "my"), CANNOT);
  // not a keep story either
  await assert.rejects(eraseStory(a.id, v.id, "keep"), CANNOT);
  const p = await db.project.findUniqueOrThrow({ where: { id: v.id } });
  assert.equal(p.erasedAt, null);
  assert.equal(p.topic, "결혼식");
  // canceled: allowed
  await db.project.update({ where: { id: v.id }, data: { canceledAt: new Date() } });
  assert.deepEqual(await eraseStory(a.id, v.id, "my"), { erased: [v.id] });
});

test("second call returns { erased: [] }", async () => {
  const { account, id } = await keptPart();
  const [r1, r2] = await Promise.all([eraseStory(account.id, id, "keep"), eraseStory(account.id, id, "keep")]);
  assert.deepEqual([r1, r2].map((r) => r.erased.length).sort(), [0, 1]);
  assert.deepEqual(await eraseStory(account.id, id, "keep"), { erased: [] });
  assert.equal(await db.event.count({ where: { projectId: id, type: "story_erased" } }), 1);
});

test("a failing file delete leaves status \"erased\", no story_erased, and eraseUnfinished() lists it; a second eraseContent after the file is fixed logs story_erased", async () => {
  const { id, keys } = await keptPart();
  // marked as eraseStory does, then the files: one of them cannot be deleted (storage down)
  await db.project.update({ where: { id }, data: { status: "erased", erasedAt: new Date(), hiddenAt: new Date() } });
  const bad = keys[0];
  const failing = (key: string) => (key === bad ? Promise.reject(new Error("storage down")) : removeStored(key));
  assert.equal(await eraseContent(id, failing), false);
  const p = await db.project.findUniqueOrThrow({ where: { id } });
  assert.equal(p.status, "erased");
  assert.equal(await db.event.count({ where: { projectId: id, type: "story_erased" } }), 0);
  const failed = await db.event.findMany({ where: { projectId: id, type: "erase_files_failed" } });
  assert.equal(failed.length, 1);
  // which file only as a short hash, and why only as a code: never the key
  const detail = failed[0].detail as { left: number; files: { f: string; why: string }[] };
  assert.equal(detail.left, 1);
  assert.deepEqual(detail.files.map((x) => [x.f.length, x.why]), [[12, "Error"]]);
  assert.ok(!JSON.stringify(detail).includes(bad.split("/")[1]));
  assert.equal(await there(bad), true);
  assert.equal(await there(keys[1]), false, "what could be deleted is deleted");
  assert.ok((await eraseUnfinished()).includes(id));

  assert.equal(await eraseContent(id), true);
  assert.equal(await there(bad), false);
  assert.equal(await db.event.count({ where: { projectId: id, type: "story_erased" } }), 1);
  assert.equal(await db.telling.count({ where: { projectId: id } }), 0);
  assert.ok(!(await eraseUnfinished()).includes(id));
});

test("Event rows of the story are gone except the erase events", async () => {
  const { account, id } = await keptPart();
  await logEvent(id, "keep_kept", { title: "바닷가 집" });
  assert.ok((await db.event.count({ where: { projectId: id } })) >= 3);
  await eraseStory(account.id, id, "keep");
  const types = (await db.event.findMany({ where: { projectId: id } })).map((e) => e.type);
  assert.deepEqual(types, ["story_erased"]);
});

test("a recording arriving after the erase is refused", async () => {
  const { account, id, participantId } = await keptPart({ kept: false });
  assert.equal((await db.project.findUniqueOrThrow({ where: { id } })).status, "telling");
  await eraseStory(account.id, id, "keep");
  const key = `keep_${id}/x.webm`;
  await keepPut(key, new Uint8Array(30).fill(2), "audio/webm");
  const r = await registerKeepVoice(id, participantId, key, "audio/webm", 10);
  assert.ok("status" in r);
  assert.equal(r.status, 409);
  assert.equal(await db.telling.count({ where: { projectId: id } }), 0);
});

test("a paid copy still answers ownVoicePossible after its kept part is erased", async () => {
  const { account, id } = await keptPart();
  assert.ok("link" in (await keepToVideo(account.id, id, "talk", null)));
  const copy = await db.project.findFirstOrThrow({ where: { keepFromId: id } });
  await db.project.update({ where: { id: copy.id }, data: { paidAt: new Date() } });
  const before = await ownVoicePossible(copy);
  assert.equal(before, true);
  await eraseStory(account.id, id, "keep");
  assert.equal(await ownVoicePossible(copy), before);
});

test("a video story: every stored file and row goes; Work-drive paths are left to the worker", async () => {
  const a = await newAccount();
  const v = await createStory(a.id, { topic: "결혼식" });
  const sub = await db.participant.findFirstOrThrow({ where: { projectId: v.id } });
  const put = (mime: string) => saveFile(v.id, mime, Buffer.from(`${mime}-${Math.random()}`));
  const k = {
    telling: await put("audio/webm"),
    read: await put("audio/mp4"),
    showing: await put("image/jpeg"),
    clip: await put("video/mp4"),
    draft: await put("video/mp4"),
    final: await put("video/mp4"),
    thumb: await put("image/jpeg"),
    asset: await put("image/png"),
    broll: await put("image/png"),
    yt: await put("image/png"),
    auto: await put("video/mp4"),
    card: await put("image/png"),
  };
  const work = "10_Projects/5_SayAndKeep/_ai_runs/C99/S01.png";
  await db.telling.create({ data: { projectId: v.id, participantId: sub.id, kind: "voice", audioPath: k.telling, text: "말씀" } });
  await db.scriptRead.create({ data: { projectId: v.id, no: 1, text: "대본", audioPath: k.read, audioMime: "audio/mp4" } });
  const showing = await db.showing.create({ data: { projectId: v.id, participantId: sub.id, filePath: k.showing, mime: "image/jpeg", originalName: "엄마.jpg", sizeBytes: 10 } });
  await db.clip.create({ data: { projectId: v.id, key: k.clip, name: "IMG_1.mov", mime: "video/mp4", kind: "video" } });
  await db.editPlan.create({ data: { projectId: v.id, version: 1, json: {}, draftKey: k.draft, finalKey: k.final, thumbs: [{ chapter: 0, shot: "s1", key: k.thumb }] } });
  const draft = await db.draft.create({ data: { projectId: v.id, version: 1, status: "approved", createdBy: "ai", checks: [] } });
  const sc = await db.scenario.create({ data: { projectId: v.id, version: 1, status: "approved", draftId: draft.id, targetSec: 180, createdBy: "ai", checks: [] } });
  const scene = await db.scene.create({ data: { scenarioId: sc.id, order: 0, durationSec: 10, sound: "narration", visual: "바다", method: "ai_image", showingIds: [], paragraphIds: [] } });
  await db.sceneAsset.create({ data: { sceneId: scene.id, kind: "visual", source: "ai", filePath: k.asset, mime: "image/png", status: "ok" } });
  await db.sceneAsset.create({ data: { sceneId: scene.id, kind: "visual", source: "ai", filePath: work, mime: "image/png", status: "replaced" } });
  await db.scenarioComment.create({ data: { scenarioId: sc.id, text: "좋아요" } });
  await db.broll.create({ data: { projectId: v.id, scenarioId: sc.id, kind: "ai", by: "ai", filePath: k.broll } });
  await db.broll.create({ data: { projectId: v.id, scenarioId: sc.id, kind: "photo", by: "ai", showingId: showing.id } });
  await db.aiJob.create({ data: { projectId: v.id, sceneId: scene.id, provider: "comfyui", kind: "image", step: "done", prompt: "sea", seed: 1, imagePath: work } });
  await db.youtubePack.create({ data: { projectId: v.id, titles: ["a", "b", "c"], description: "설명", thumbs: [k.yt] } });
  await db.project.update({ where: { id: v.id }, data: { autoVideoPath: k.auto, talkCardPath: k.card, lookWords: "흰 머리", videoComment: "좋아요", voicePick: "v1", exportedTo: work } });
  for (const key of Object.values(k)) assert.equal(await there(key), true);

  assert.deepEqual(await eraseStory(a.id, v.id, "my"), { erased: [v.id] });

  for (const [name, key] of Object.entries(k)) assert.equal(await there(key), false, `${name} deleted`);
  const p = await db.project.findUniqueOrThrow({ where: { id: v.id } });
  for (const f of ["topic", "lookWords", "videoComment", "voicePick", "autoVideoPath", "talkCardPath", "exportedTo"] as const) assert.equal(p[f], null, f);
  assert.ok(p.stoppedAt);
  for (const n of await Promise.all([
    db.telling.count({ where: { projectId: v.id } }),
    db.scriptRead.count({ where: { projectId: v.id } }),
    db.showing.count({ where: { projectId: v.id } }),
    db.clip.count({ where: { projectId: v.id } }),
    db.editPlan.count({ where: { projectId: v.id } }),
    db.scenario.count({ where: { projectId: v.id } }),
    db.scene.count({ where: { scenarioId: sc.id } }),
    db.broll.count({ where: { projectId: v.id } }),
    db.aiJob.count({ where: { projectId: v.id } }),
    db.youtubePack.count({ where: { projectId: v.id } }),
    db.draft.count({ where: { projectId: v.id } }),
  ]))
    assert.equal(n, 0);
  const done = await db.event.findFirstOrThrow({ where: { projectId: v.id, type: "story_erased" } });
  assert.deepEqual(done.detail, { files: 12 });
  assert.equal(await db.event.count({ where: { projectId: v.id, type: "erase_copies_wanted" } }), 1);
});

test("a keep recording's cached copy on this machine goes too", async () => {
  const { account, id, keys } = await keptPart();
  const cached = await localPath(keys[0]); // as the worker does before transcribing or making the PDF
  assert.ok(cached.startsWith(process.env.FILE_CACHE_DIR!));
  assert.equal(existsSync(cached), true);
  await eraseStory(account.id, id, "keep");
  assert.equal(await there(keys[0]), false);
  assert.equal(existsSync(cached), false);
});

test("eraseUnfinished keeps an erased story whose status was changed afterwards, until story_erased", async () => {
  const { id } = await keptPart();
  await db.project.update({ where: { id }, data: { status: "erased", erasedAt: new Date(), hiddenAt: new Date() } });
  await db.project.update({ where: { id }, data: { status: KEPT } }); // a late write (e.g. a worker step) overwrote the status
  assert.ok((await eraseUnfinished()).includes(id));
  assert.equal(await eraseContent(id), true);
  assert.ok(!(await eraseUnfinished()).includes(id));
});

test("marking is all or nothing: an erased story always has hiddenAt, an unpaid one stoppedAt", async () => {
  const a = await newAccount();
  const v = await createStory(a.id, { topic: "결혼식" });
  assert.deepEqual(await eraseStory(a.id, v.id, "my"), { erased: [v.id] });
  const p = await db.project.findUniqueOrThrow({ where: { id: v.id } });
  assert.ok(p.erasedAt && p.hiddenAt && p.stoppedAt);
  assert.equal(p.hiddenAt.getTime(), p.erasedAt.getTime());
  assert.equal(p.stoppedAt.getTime(), p.erasedAt.getTime());
});

// --- the Mac worker's part: copies on this Mac, the Work drive and the PC ---

const RUNS = () => path.join(WORK(), "10_Projects", "5_SayAndKeep", "_ai_runs");
const pad2 = (n: number) => String(n).padStart(2, "0");
/** As requestName writes it: local time. */
const stamp = (d: Date) => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
const run = (code: string, step = "S01-t2i", at = new Date()) => `sayandkeep-${stamp(at)}-${code}-${step}-ab12`;

function put(...parts: string[]) {
  const f = path.join(WORK(), ...parts);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, "x");
  return f;
}

const BACKUP = process.env.WORK_BACKUP_ROOT!;

/** An empty Work drive (and an empty backup) with the folders the relay and the PC's job runner use. */
async function workDrive() {
  await rm(BACKUP, { recursive: true, force: true });
  mkdirSync(path.join(BACKUP, "Work_Backup", "10_Projects", "5_SayAndKeep"), { recursive: true });
  mkdirSync(path.join(BACKUP, "Work_Backup_History"), { recursive: true });
  await rm(WORK(), { recursive: true, force: true });
  mkdirSync(RUNS(), { recursive: true });
  for (const a of ["Relay", "Jobs"]) for (const b of ["inbox", "running", "done", "out"]) mkdirSync(path.join(WORK(), "30_Workflows", a, b), { recursive: true });
}

/** An unpaid video story the customer erased. */
async function erasedVideo() {
  const a = await newAccount();
  const v = await createStory(a.id, { topic: "바다" });
  await eraseStory(a.id, v.id, "my");
  return { id: v.id, code: v.code };
}
const jobsSent = () => readdirSync(path.join(WORK(), "30_Workflows", "Jobs", "inbox"));
/** With no backup running, whatever this Mac is doing right now. */
const idle = async () => false;
const eraseCopies = (id: string, running = idle) => eraseCopiesNow(id, running);
const doneEvents = (projectId: string) => db.event.findMany({ where: { projectId, type: "erase_copies_done" } });

test("eraseCopiesWanted lists a story until erase_copies_done is logged", async () => {
  const { id } = await erasedVideo();
  assert.ok((await eraseCopiesWanted(0)).includes(id));
  await logEvent(id, "erase_copies_done", {});
  assert.ok(!(await eraseCopiesWanted(0)).includes(id));
  // a re-run of eraseContent keeps the mark: the copies are not deleted again and again
  assert.equal(await eraseContent(id), true);
  assert.ok(!(await eraseCopiesWanted(0)).includes(id));
});

test("eraseCopies removes the clips work folder and this Mac's cached files", async () => {
  await workDrive();
  const { id } = await erasedVideo();
  const gone = [path.join(process.env.CLIPS_WORK_DIR!, id), ...["", "r2_", "keep_"].map((x) => path.join(process.env.FILE_CACHE_DIR!, x + id))];
  const stay = [path.join(process.env.CLIPS_WORK_DIR!, `${id}x`), path.join(process.env.FILE_CACHE_DIR!, `${id}x`)];
  for (const d of [...gone, ...stay]) {
    mkdirSync(path.join(d, "sub"), { recursive: true });
    writeFileSync(path.join(d, "sub", "x"), "x");
  }
  await eraseCopies(id);
  for (const d of gone) assert.equal(existsSync(d), false, d);
  for (const d of stay) assert.equal(existsSync(d), true, d);
  assert.equal((await doneEvents(id)).length, 1);
});

test("eraseCopies deletes this story's files on the Work drive, and nothing of another story or of Tim's", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  const other = `${code}0`; // C1 must never match C10
  const day = stamp(new Date()).slice(0, 8);
  const old = new Date(Date.now() - 3 * 24 * 3600 * 1000); // an earlier story that had the same code (another database)
  const runs = ["10_Projects", "5_SayAndKeep", "_ai_runs"];
  const relay = ["30_Workflows", "Relay"];
  const jobs = ["30_Workflows", "Jobs"];
  const gone = [
    put(...runs, code, `${day}_${run(code)}`, "files", "a.png"),
    put(...runs, code, `${day}_${run(code, "warm")}`, "_result.json"),
    put(...runs, code, "clip_inputs", `${code}-S01-${Date.now()}.png`),
    put(...runs, code, "edit_inputs", `${code}-S02-${Date.now()}.png`),
    put(...runs, code, "ref_inputs", `${code}-S12-face-${Date.now()}.png`),
    put(...runs, code, "talk_inputs", `${code}-S01-p03-${Date.now()}.wav`),
    put(...relay, "inbox", `${run(code)}.json`),
    put(...relay, "done", `${run(code)}.json`),
    put(...relay, "out", `${run(code)}.json`),
    put(...relay, "out", `${run(code)}_files`, "a.png"),
    put(...jobs, "inbox", `${run(code, "S01-copy")}.ps1`),
    put(...jobs, "done", `${run(code, "S01-copy")}.ps1`),
    put(...jobs, "out", `${run(code, "S01-copy")}.log`),
  ];
  const stay = [
    put(...runs, other, `${day}_${run(other)}`, "files", "a.png"),
    put(...runs, other, "clip_inputs", `${other}-S01-${Date.now()}.png`),
    put(...runs, code, "pixabay_test_v1", "note.md"),
    put(...runs, code, `${stamp(old).slice(0, 8)}_${run(code, "S01-t2i", old)}`, "files", "a.png"),
    put(...runs, code, "clip_inputs", `${code}-S01-${old.getTime()}.png`),
    put(...relay, "done", `${run(other)}.json`),
    put(...relay, "done", `${run(code, "S01-t2i", old)}.json`),
    put(...relay, "out", `${run(other)}_files`, "a.png"),
    put(...relay, "out", `claude-${stamp(new Date())}-${code}-S01-t2i.json`),
    put(...jobs, "done", `${run(other, "S01-copy")}.ps1`),
    put("10_Projects", "5_SayAndKeep", "_library", code, "a.png"),
    put("10_Projects", "5_SayAndKeep", "_tests", code, "a.png"),
    put("10_Projects", "5_SayAndKeep", "_design", code, "a.png"),
    put("10_Projects", "5_SayAndKeep", `${code}_Story`, "07_Final", "a.mp4"),
  ];
  await eraseCopies(id);
  for (const f of gone) assert.equal(existsSync(f), false, f);
  for (const f of stay) assert.equal(existsSync(f), true, f);
  assert.equal((await doneEvents(id)).length, 1);
});

test("eraseCopies removes the story's emptied _ai_runs folder", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  put("10_Projects", "5_SayAndKeep", "_ai_runs", code, "clip_inputs", `${code}-S01-${Date.now()}.png`);
  await eraseCopies(id);
  assert.deepEqual(readdirSync(RUNS()), []);
});

test("eraseCopies sends the PC a job for exactly this story's ComfyUI files", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  await eraseCopies(id);
  const name = jobsSent().find((n) => n.includes(`-${code}-erased-`));
  assert.ok(name);
  const script = readFileSync(path.join(WORK(), "30_Workflows", "Jobs", "inbox", name), "utf8");
  assert.ok(script.includes(`'^sayandkeep_${code}-S\\d+[._]'`), script);
  assert.ok(script.includes(`output\\SayAndKeep\\${code}'`), script);
  assert.ok(script.includes(`'^${code}-S\\d+_'`), script);
  assert.ok(script.includes("LastWriteTimeUtc -ge $since"), script);
  assert.ok(script.indexOf("$ErrorActionPreference = 'Stop'") < script.indexOf("$since ="), script);
  assert.ok(script.includes("$ErrorActionPreference = 'Stop'"), script);
  assert.ok(!/-Recurse/i.test(script));
});

test("eraseCopies is not done while the PC still works on the story, or the Work drive is away", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  const busy = put("30_Workflows", "Relay", "running", `${run(code)}.json`);
  await assert.rejects(eraseCopies(id), /still working/);
  assert.equal(existsSync(busy), true);
  assert.equal((await doneEvents(id)).length, 0);
  assert.deepEqual(jobsSent(), []);
  await rm(WORK(), { recursive: true, force: true });
  await assert.rejects(eraseCopies(id), /Work drive/);
  assert.ok((await eraseCopiesWanted(0)).includes(id));
  await workDrive();
  await eraseCopies(id);
  assert.ok(!(await eraseCopiesWanted(0)).includes(id));
});

test("eraseCopies refuses a story that is not erased", async () => {
  await workDrive();
  const a = await newAccount();
  const v = await createStory(a.id, { topic: "바다" });
  const f = put("10_Projects", "5_SayAndKeep", "_ai_runs", v.code, "clip_inputs", `${v.code}-S01-${Date.now()}.png`);
  await assert.rejects(eraseCopies(v.id), /not marked erased/);
  assert.equal(existsSync(f), true);
  assert.deepEqual(jobsSent(), []);
});

test("eraseCopies refuses an odd code before deleting anything on the Work drive", async () => {
  await workDrive();
  const { id } = await erasedVideo();
  const f = put("10_Projects", "5_SayAndKeep", "_library", "a.png");
  const odd = `../_library/${Date.now()}`;
  await db.project.update({ where: { id }, data: { code: odd } });
  await assert.rejects(eraseCopies(id), /odd project code/);
  assert.equal(existsSync(f), true);
  assert.deepEqual(jobsSent(), []);
  assert.equal((await doneEvents(id)).length, 0);
});

test("eraseUnfinished with a minimum age leaves a story the site is erasing right now", async () => {
  const { id } = await keptPart();
  await db.project.update({ where: { id }, data: { status: "erased", erasedAt: new Date(), hiddenAt: new Date() } });
  assert.ok(!(await eraseUnfinished(5 * 60_000)).includes(id));
  assert.ok((await eraseUnfinished()).includes(id));
  await db.project.update({ where: { id }, data: { erasedAt: new Date(Date.now() - 6 * 60_000) } });
  assert.ok((await eraseUnfinished(5 * 60_000)).includes(id));
  assert.equal(await eraseContent(id), true);
});

test("eraseCopies: face copies go only when they are this story's: not an older story's with the same code, not C10's for C1", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  const refs = (c: string) => ["10_Projects", "5_SayAndKeep", "_ai_runs", c, "ref_inputs"];
  const old = Date.now() - 3 * 24 * 3600 * 1000;
  const newer = put(...refs(code), `${code}-S01-face-${Date.now()}.png`);
  const older = put(...refs(code), `${code}-S01-face-${old}.png`);
  const other = put(...refs(`${code}0`), `${code}0-S01-face-${Date.now()}.png`);
  await eraseCopies(id);
  assert.equal(existsSync(newer), false);
  assert.equal(existsSync(older), true);
  assert.equal(existsSync(other), true);
  // the PC: one job only, and everything it deletes goes through the date guard
  const sent = jobsSent();
  assert.equal(sent.length, 1, sent.join(", "));
  const lines = readFileSync(path.join(WORK(), "30_Workflows", "Jobs", "inbox", sent[0]), "utf8").split("\r\n");
  const since = new Date((await db.project.findUniqueOrThrow({ where: { id } })).createdAt.getTime() - 60_000).toISOString();
  assert.ok(lines.includes(`$since = [DateTimeOffset]::Parse('${since}').UtcDateTime`), lines.join("\n"));
  assert.ok(lines.some((l) => l.startsWith("function Mine(") && l.includes("$_.Name -cmatch $re -and $_.LastWriteTimeUtc -ge $since")));
  const removes = lines.filter((l) => l.includes("Remove-Item"));
  assert.equal(removes.length, 2);
  for (const l of removes) assert.ok(l.startsWith("Mine '"), l);
  const inInput = new RegExp(removes[0].match(/'(\^sayandkeep_[^']+)'/)![1]);
  assert.ok(inInput.test(`sayandkeep_${code}-S01_face_ref_abc123.png`));
  assert.ok(!inInput.test(`sayandkeep_${code}0-S01_face_ref_abc123.png`));
});

test("the normal photo delete (photo_copies_wanted) is unchanged: every face copy of the code, whatever its date", async () => {
  await workDrive();
  const a = await newAccount();
  const { id, code } = await createStory(a.id, { topic: "바다" });
  const refs = ["10_Projects", "5_SayAndKeep", "_ai_runs", code, "ref_inputs"];
  const old = `${code}-S01-face-${Date.now() - 3 * 24 * 3600 * 1000}.png`;
  const now = `${code}-S02-face-${Date.now()}.png`;
  const faces = [old, now].map((n) => put(...refs, n));
  const ref = put(...refs, `${code}-S01-${Date.now()}.png`);
  assert.deepEqual((await deletePhotoCopies(id)).sort(), [old, now].sort());
  for (const f of faces) assert.equal(existsSync(f), false);
  assert.equal(existsSync(ref), true);
  const [job] = jobsSent();
  assert.ok(job.includes(`-${code}-photo_gone-`));
  const glob = `'C:\\ComfyUI_windows_portable\\ComfyUI\\input\\sayandkeep_${code}-S*_face_ref_*.png'`;
  assert.equal(
    readFileSync(path.join(WORK(), "30_Workflows", "Jobs", "inbox", job), "utf8"),
    "\uFEFF" +
      [
        `# SayAndKeep: delete the customer's photo copies for ${code} (approved video)`,
        `Remove-Item -Path ${glob} -Force -ErrorAction SilentlyContinue`,
        `'left: ' + (Get-ChildItem -Path ${glob} -ErrorAction SilentlyContinue).Count`,
      ].join("\r\n"),
  );
  const ev = await db.event.findFirstOrThrow({ where: { projectId: id, type: "photo_copies_deleted" } });
  assert.deepEqual(ev.detail, { work: [old, now], pc: "job sent", backgroundCache: 0 });
});

// --- the Work drive's backup ---

const MIRROR = "Work_Backup";
const day10 = path.join("Work_Backup_History", "2026-12-10");
const day11 = path.join("Work_Backup_History", "2026-12-11");
const ROOTS = [MIRROR, day10, day11];
const HOME = path.join("10_Projects", "5_SayAndKeep");
function back(...parts: string[]) {
  const f = path.join(BACKUP, ...parts);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, "x");
  return f;
}
const hours = (n: number) => new Date(Date.now() + n * 3600_000);

test("eraseCopies deletes this story's files from the backup's mirror and every dated folder, and nothing else", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  const other = `${code}0`;
  const gone: string[] = [];
  const stay: string[] = [];
  for (const root of ROOTS) {
    const ai = [root, HOME, "_ai_runs"];
    const relay = [root, "30_Workflows", "Relay"];
    const jobs = [root, "30_Workflows", "Jobs"];
    const at = (c: string, d = new Date(), step = "S01-t2i") => `${stamp(d).slice(0, 8)}_${run(c, step, d)}`;
    const old = hours(-72); // an older story with the same code (another database)
    const late = hours(3); // a newer one
    gone.push(
      back(...ai, code, at(code), "files", "a.png"),
      back(...ai, code, `._${at(code)}`),
      back(...ai, code, "clip_inputs", `${code}-S01-${Date.now()}.png`),
      back(...ai, code, "edit_inputs", `${code}-S02-${Date.now()}.png`),
      back(...ai, code, "ref_inputs", `${code}-S12-face-${Date.now()}.png`),
      back(...ai, code, "ref_inputs", `._${code}-S12-face-${Date.now()}.png`),
      back(...ai, code, "talk_inputs", `${code}-S01-p03-${Date.now()}.wav`),
      back(...relay, "inbox", `${run(code)}.json`),
      back(...relay, "done", `${run(code)}.json`),
      back(...relay, "done", `._${run(code)}.json`),
      back(...relay, "out", `${run(code)}_files`, "a.png"),
      back(...jobs, "done", `${run(code, "S01-copy")}.ps1`),
      back(...jobs, "out", `${run(code, "S01-copy")}.log`),
      // in the backup nothing runs: a file copied out of running/ is only a copy
      back(...relay, "running", `${run(code)}.json`),
      back(...jobs, "running", `${run(code, "S01-copy")}.ps1`),
    );
    for (const d of [old, late]) {
      stay.push(
        back(...ai, code, at(code, d), "files", "a.png"),
        back(...ai, code, `._${at(code, d)}`),
        back(...ai, code, "clip_inputs", `${code}-S01-${d.getTime()}.png`),
        back(...relay, "done", `${run(code, "S01-t2i", d)}.json`),
        back(...relay, "running", `${run(code, "S01-t2i", d)}.json`),
      );
    }
    stay.push(
      back(...ai, other, at(other), "files", "a.png"),
      back(...ai, other, "clip_inputs", `${other}-S01-${Date.now()}.png`),
      back(...relay, "done", `${run(other)}.json`),
      back(...relay, "done", `._${run(other)}.json`),
      back(...relay, "out", `claude-${stamp(new Date())}-${code}-S01-t2i.json`),
      back(...relay, "relay.log"),
      back(...ai, code, "pixabay_test_v1", "note.md"),
      back(root, HOME, "_library", code, "a.png"),
      back(root, HOME, `${code}_Story_v4`, "07_Final", "a.mp4"),
      back(root, "60_Vault", `${run(code)}.json`),
    );
  }
  await eraseCopies(id);
  for (const f of gone) assert.equal(existsSync(f), false, f);
  for (const f of stay) assert.equal(existsSync(f), true, f);
  const [done, ...more] = await doneEvents(id);
  assert.equal(more.length, 0);
  // per root: 5 in _ai_runs, 7 in Relay and Jobs, 5 left in _ai_runs/<CODE>; companions are not counted
  assert.deepEqual((done.detail as { backup: unknown }).backup, { runs: 15, requests: 21, left: 15, roots: 3 });
  // again (a retry after a later part failed): nothing left to find, no error
  await eraseCopies(id);
  for (const f of stay) assert.equal(existsSync(f), true, f);
});

test("backup: the story's emptied folder goes with its companions", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  back(MIRROR, HOME, "_ai_runs", code, "ref_inputs", `${code}-S01-face-${Date.now()}.png`);
  back(MIRROR, HOME, "_ai_runs", code, "._ref_inputs");
  back(MIRROR, HOME, "_ai_runs", `._${code}`);
  await eraseCopies(id);
  assert.deepEqual(readdirSync(path.join(BACKUP, MIRROR, HOME, "_ai_runs")), []);
});

test("backup: links are not followed, odd folder names are left, a dated folder without 10_Projects is fine", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  const file = `${code}-S01-${Date.now()}.png`;
  const tail = ["_ai_runs", code, "clip_inputs", file];
  const stay = [
    back("elsewhere", HOME, ...tail),
    back("Work_Backup_History", "2026-12-10_keep", HOME, ...tail),
    back(day10, "60_Vault", "a.md"),
  ];
  symlinkSync(path.join(BACKUP, "elsewhere"), path.join(BACKUP, "Work_Backup_History", "2026-12-09"));
  mkdirSync(path.join(BACKUP, day11));
  symlinkSync(path.join(BACKUP, "elsewhere", "10_Projects"), path.join(BACKUP, day11, "10_Projects")); // a link further down
  await eraseCopies(id);
  for (const f of stay) assert.equal(existsSync(f), true, f);
  const [done] = await doneEvents(id);
  assert.deepEqual((done.detail as { backup: unknown }).backup, { runs: 0, requests: 0, left: 0, roots: 3 });
});

test("backup drive missing or not holding the backup: not done, the PC is not asked, and a later try finishes", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  const onWork = put(HOME, "_ai_runs", code, "clip_inputs", `${code}-S01-${Date.now()}.png`);
  await rm(BACKUP, { recursive: true, force: true });
  await assert.rejects(eraseCopies(id), /backup drive/);
  assert.equal(existsSync(onWork), false); // Mac and Work come first
  mkdirSync(BACKUP); // the drive without its mirror
  await assert.rejects(eraseCopies(id), /backup drive/);
  assert.equal((await doneEvents(id)).length, 0);
  assert.deepEqual(jobsSent(), []);
  mkdirSync(path.join(BACKUP, MIRROR)); // an empty mirror
  mkdirSync(path.join(BACKUP, "Work_Backup_History"));
  await assert.rejects(eraseCopies(id), /backup drive/);
  mkdirSync(path.join(BACKUP, MIRROR, HOME), { recursive: true });
  await rm(path.join(BACKUP, "Work_Backup_History"), { recursive: true }); // no history
  await assert.rejects(eraseCopies(id), /backup drive/);
  assert.equal((await doneEvents(id)).length, 0);
  mkdirSync(path.join(BACKUP, "Work_Backup_History"));
  await eraseCopies(id);
  assert.equal((await doneEvents(id)).length, 1);
});

test("backup running: nothing in it is touched and the erase is not done; started meanwhile: not done either", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  const f = back(MIRROR, "30_Workflows", "Relay", "done", `${run(code)}.json`);
  await assert.rejects(eraseCopies(id, async () => true), /backup is running/);
  assert.equal(existsSync(f), true);
  let asked = 0;
  await assert.rejects(eraseCopies(id, async () => asked++ > 0), /backup is running/);
  assert.equal((await doneEvents(id)).length, 0);
  assert.deepEqual(jobsSent(), []);
  await eraseCopies(id);
  assert.equal((await doneEvents(id)).length, 1);
});

test("backup: the history folder itself is not followed when it is a link", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  const f = back("elsewhere", "2026-12-10", HOME, "_ai_runs", code, "clip_inputs", `${code}-S01-${Date.now()}.png`);
  await rm(path.join(BACKUP, "Work_Backup_History"), { recursive: true });
  symlinkSync(path.join(BACKUP, "elsewhere"), path.join(BACKUP, "Work_Backup_History"));
  await assert.rejects(eraseCopies(id), /backup drive/);
  assert.equal(existsSync(f), true);
  assert.equal((await doneEvents(id)).length, 0);
});

test("backupInPs: the script, or an rsync of its own left behind", () => {
  const dst = "/Volumes/Vlog-1/Back UP/Work_Backup/";
  assert.equal(backupInPs("/sbin/launchd\n/bin/bash /Volumes/work/30_Workflows/Scripts/backup_work.sh\n"), true);
  assert.equal(backupInPs(`/sbin/launchd\nrsync -rt --delete --stats /Volumes/work/ ${dst}\n`), true);
  assert.equal(backupInPs(`/usr/libexec/rsync/rsync.openrsync --server . ${dst}\n`), true);
  assert.equal(backupInPs(`rsync -a /a/ /b/\nls ${dst}\n`), false); // not on one line
  assert.equal(backupInPs("/sbin/launchd\n"), false);
});

test("realDriveRefused: only a remote database may delete on the real drives", () => {
  const local = "postgresql://localhost:5432/sayandkeep";
  const remote = "postgresql://u@ep-x.us-east-1.aws.neon.tech/db";
  for (const root of [undefined, "", "/Volumes/work", "/Volumes/work/", "/volumes/Work", "/Volumes/x/../work", "/Volumes/work/_tests", "/Volumes/Vlog-1/Back UP", "/Volumes/Vlog-1/Back UP/"]) {
    assert.equal(realDriveRefused(local, root), true, String(root));
    assert.equal(realDriveRefused(undefined, root), true, String(root));
    assert.equal(realDriveRefused(remote, root), false, String(root));
  }
  assert.equal(realDriveRefused(local, "/tmp/work"), false);
  assert.equal(realDriveRefused(local, "/Volumes/workshop"), false);
});

// The code is an odd one in these two: should the guard ever fail, the next check refuses before any drive is touched.
test("a local database: the Work, backup and PC deletes each refuse the real drives", async () => {
  const now = new Date();
  const story = { code: "../x", createdAt: now, erasedAt: now };
  const { WORK_ROOT, WORK_BACKUP_ROOT } = process.env;
  const link = path.join(dir, "_link");
  symlinkSync("/Volumes/work", link); // a link to the real drive is the real drive
  try {
    for (const root of [undefined, "/Volumes/work", ...(existsSync("/Volumes/work") ? [link] : [])]) {
      if (root) process.env.WORK_ROOT = root;
      else delete process.env.WORK_ROOT;
      await assert.rejects(deleteWorkCopies(story), /development database/);
      await assert.rejects(deletePcCopies(story), /development database/);
    }
    for (const root of [undefined, "/Volumes/Vlog-1/Back UP"]) {
      if (root) process.env.WORK_BACKUP_ROOT = root;
      else delete process.env.WORK_BACKUP_ROOT;
      await assert.rejects(deleteBackupCopies(story, idle), /development database/);
    }
  } finally {
    Object.assign(process.env, { WORK_ROOT, WORK_BACKUP_ROOT });
    await rm(link);
  }
});

test("a local database: eraseCopies refuses before its first delete when either root is the real one", async () => {
  await workDrive();
  const { id } = await erasedVideo();
  await db.project.update({ where: { id }, data: { code: `../x/${Date.now()}` } });
  const onMac = path.join(process.env.CLIPS_WORK_DIR!, id, "x");
  mkdirSync(path.dirname(onMac), { recursive: true });
  writeFileSync(onMac, "x");
  for (const name of ["WORK_ROOT", "WORK_BACKUP_ROOT"]) {
    const before = process.env[name];
    delete process.env[name];
    try {
      await assert.rejects(eraseCopies(id), /development database/);
    } finally {
      process.env[name] = before;
    }
    assert.equal(existsSync(onMac), true, name);
  }
  assert.deepEqual(jobsSent(), []);
  assert.equal((await doneEvents(id)).length, 0);
});

test("backup drive pulled out halfway: an empty look is not a finished erase", async () => {
  await workDrive();
  const { id } = await erasedVideo();
  const pulled = async () => {
    await rm(BACKUP, { recursive: true, force: true }); // gone right after the first look
    return false;
  };
  await assert.rejects(eraseCopies(id, pulled), /backup drive/);
  assert.equal((await doneEvents(id)).length, 0);
});

test("isBackupRunning sees a process with backup_work.sh on its command line", async () => {
  const p = spawn(process.execPath, ["-e", "console.log(1); setTimeout(() => {}, 30000)", "backup_work.sh"]);
  try {
    await new Promise((ok) => p.stdout.once("data", ok));
    assert.equal(await isBackupRunning(), true);
  } finally {
    p.kill();
  }
});

test("deleteBackupCopies refuses an odd code", async () => {
  await workDrive();
  const now = new Date();
  await assert.rejects(deleteBackupCopies({ code: "../x", createdAt: now, erasedAt: now }, idle), /odd project code/);
});

test("upper date limit: a file of the same code dated 3 hours after the erase stays on Work, and the PC job has the limit", async () => {
  await workDrive();
  const { id, code } = await erasedVideo();
  const late = hours(3);
  const stay = [
    put(HOME, "_ai_runs", code, `run_${run(code, "S01-t2i", late)}`, "a.png"),
    put(HOME, "_ai_runs", code, "ref_inputs", `${code}-S01-face-${late.getTime()}.png`),
    put("30_Workflows", "Relay", "done", `${run(code, "S01-t2i", late)}.json`),
    put("30_Workflows", "Relay", "running", `${run(code, "S01-t2i", late)}.json`), // another story's: not "busy" either
  ];
  const gone = put("30_Workflows", "Relay", "done", `${run(code, "S01-t2i", hours(1))}.json`);
  await eraseCopies(id);
  for (const f of stay) assert.equal(existsSync(f), true, f);
  assert.equal(existsSync(gone), false);
  const script = readFileSync(path.join(WORK(), "30_Workflows", "Jobs", "inbox", jobsSent()[0]), "utf8");
  const erasedAt = (await db.project.findUniqueOrThrow({ where: { id } })).erasedAt!;
  const until = new Date(erasedAt.getTime() + 2 * 3600_000).toISOString();
  assert.ok(script.includes(`$until = [DateTimeOffset]::Parse('${until}').UtcDateTime`), script);
  assert.ok(script.includes("$_.LastWriteTimeUtc -ge $since -and $_.LastWriteTimeUtc -le $until"), script);
});

test("eraseCopiesWanted leaves a story erased less than 5 minutes ago", async () => {
  const { id } = await erasedVideo();
  assert.ok(!(await eraseCopiesWanted()).includes(id));
  await db.project.update({ where: { id }, data: { erasedAt: new Date(Date.now() - 4 * 60_000) } });
  assert.ok(!(await eraseCopiesWanted()).includes(id));
  await db.project.update({ where: { id }, data: { erasedAt: new Date(Date.now() - 6 * 60_000) } });
  assert.ok((await eraseCopiesWanted()).includes(id));
});

// --- final review: what an erase left behind ---

const keepDir = (id: string) => path.join(dir, `keep_${id}`);

test("text fixed twice: every PDF version goes, also after a failed file delete", async () => {
  for (const failFirst of [false, true]) {
    const { account, id } = await keptPart();
    const other = await keptPart();
    for (const text of ["처음 글이에요.", "두 번 고친 글이에요."]) {
      await keepEditText(id, text);
      await makeKeepPdf(id);
    }
    const pdfs = [2, 3].map((v) => `keep_${id}/story-v${v}.pdf`);
    for (const k of pdfs) assert.equal(await there(k), true, k);
    if (failFirst) {
      await db.project.update({ where: { id }, data: { status: "erased", erasedAt: new Date(), hiddenAt: new Date() } });
      assert.equal(await eraseContent(id, (k) => (k === pdfs[0] ? Promise.reject(new Error("down")) : removeStored(k))), false);
      assert.equal(await there(pdfs[0]), true);
      assert.equal(await eraseContent(id), true);
    } else await eraseStory(account.id, id, "keep");
    for (const k of pdfs) assert.equal(await there(k), false, k);
    assert.deepEqual(existsSync(keepDir(id)) ? readdirSync(keepDir(id)) : [], []);
    for (const k of other.keys) assert.equal(await there(k), true, "another story's files stay");
  }
});

test("a recording uploaded and never registered goes; when the folder cannot be listed the PDF versions still go", async () => {
  const one = await keptPart();
  const lost = keepKey(one.id, "audio/mp4");
  await keepPut(lost, new Uint8Array(9), "audio/mp4");
  writeFileSync(path.join(dir, "keep_file"), "x"); // beside the folders, in none of them
  await eraseStory(one.account.id, one.id, "keep");
  assert.equal(await there(lost), false);
  assert.ok(existsSync(path.join(dir, "keep_file")));

  // the list fails (here: no right to read the folder; R2: the key may not allow it)
  const two = await keptPart();
  await keepEditText(two.id, "고친 글이에요.");
  await makeKeepPdf(two.id);
  chmodSync(keepDir(two.id), 0o300);
  try {
    assert.deepEqual(await eraseStory(two.account.id, two.id, "keep"), { erased: [two.id] });
  } finally {
    chmodSync(keepDir(two.id), 0o700);
  }
  assert.equal(await db.event.count({ where: { projectId: two.id, type: "story_erased" } }), 1);
  // only a name that no row and no rule tells stays (the fixture's first PDF has a random one, real PDFs do not)
  assert.deepEqual(readdirSync(keepDir(two.id)), [two.keys[2].split("/")[1]]);
});

test("words written after a finished erase: found again, cleared, and then not returned any more", async () => {
  const { account, id } = await keptPart();
  await eraseStory(account.id, id, "keep");
  assert.ok(!(await eraseUnfinished()).includes(id));
  const late: [string, () => Promise<unknown>][] = [
    ["status", () => db.project.update({ where: { id }, data: { status: "own_review" } })],
    ["draft", () => db.draft.create({ data: { projectId: id, version: 1, status: "customer_review", createdBy: "ai", checks: [], paragraphs: { create: [{ order: 0, text: "늦은 글", sources: [], showingIds: [] }] } } })],
    ["character", () => db.project.update({ where: { id }, data: { character: "an old man" } })],
    ["event", () => logEvent(id, "topic", { topic: "바닷가 집" })],
    ["scope", () => db.scopeItem.create({ data: { projectId: id, key: "what", value: "바닷가 집", source: "heard" } })],
  ];
  for (const [what, write] of late) {
    await write();
    assert.ok((await eraseUnfinished()).includes(id), `${what}: found`);
    assert.equal(await eraseContent(id), true);
    assert.ok(!(await eraseUnfinished()).includes(id), `${what}: not again`);
    assert.equal((await db.project.findUniqueOrThrow({ where: { id } })).status, "erased", what);
  }
  assert.equal(await db.draft.count({ where: { projectId: id } }), 0);
  assert.equal(await db.event.count({ where: { projectId: id, type: "story_erased" } }), 1);
});

test("work that was running when the story was erased writes nothing back", async () => {
  const { account, id } = await keptPart();
  await eraseStory(account.id, id, "keep");
  const story = await import("./story");
  const { writeCharacter } = await import("./look");
  for (const go of [() => story.startHearing(id), () => story.makeOwn(id), () => story.polish(id), () => story.nameTopic(id, "어릴 때 우리 집은 바닷가에 있었어요."), () => writeCharacter(id)]) await go();
  const p = await db.project.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([p.status, p.topic, p.character], ["erased", null, null]);
  for (const n of [await db.draft.count({ where: { projectId: id } }), await db.scopeItem.count({ where: { projectId: id } }), await db.event.count({ where: { projectId: id, type: { in: ["topic", "character_written"] } } })]) assert.equal(n, 0);
  // what a step still leaves (the reason an AI call failed, on its Job row) is cleared by the next run
  await eraseContent(id);
  assert.ok(!(await eraseUnfinished()).includes(id));
});

test("a PDF made while the story is being erased is deleted again", async () => {
  const { id } = await keptPart();
  // the mark comes first here; makeKeepPdf reads the text all the same, so the PDF is stored and then its key refused
  await db.project.update({ where: { id }, data: { status: "erased", erasedAt: new Date() } });
  await makeKeepPdf(id).catch(() => {});
  assert.equal(await there(`keep_${id}/story-v1.pdf`), false);
});

test("a photo that arrives during the erase: its file goes too", async () => {
  const { account, id } = await keptPart();
  await eraseStory(account.id, id, "keep");
  const { dropIfErased } = await import("./upload");
  const key = await saveFile(id, "image/jpeg", Buffer.from("photo"));
  assert.equal(await dropIfErased(id, key), true);
  assert.equal(await there(key), false);
  const other = await keptPart();
  const stays = await saveFile(other.id, "image/jpeg", Buffer.from("photo"));
  assert.equal(await dropIfErased(other.id, stays), false);
  assert.equal(await there(stays), true);
});

test("a file that always fails: one event for each file and reason, the others go, and it is tried again", async () => {
  const { id, keys } = await keptPart();
  await db.project.update({ where: { id }, data: { status: "erased", erasedAt: new Date(), hiddenAt: new Date() } });
  let why = "AccessDenied";
  let tries = 0;
  const failing = (key: string) => (key === keys[0] ? (tries++, Promise.reject(Object.assign(new Error(`no ${key}`), { code: why }))) : removeStored(key));
  const logged = () => db.event.count({ where: { projectId: id, type: "erase_files_failed" } });
  for (let i = 0; i < 4; i++) assert.equal(await eraseContent(id, failing), false);
  assert.deepEqual([tries, await logged()], [4, 1]);
  assert.equal(await there(keys[1]), false);
  why = "SlowDown";
  for (let i = 0; i < 2; i++) assert.equal(await eraseContent(id, failing), false);
  assert.equal(await logged(), 2);
});

test("the worker's erase step: finishes the content, then the copies; leaves a story erased just now; a failure waits and stops nobody", async () => {
  await workDrive();
  const lines: string[] = [];
  const old = new Date(Date.now() - 10 * 60_000);
  // one the site could not finish, one whose copies are left, one erased just now
  const a = await newAccount();
  const half = await createStory(a.id, { topic: "바다" });
  await db.telling.create({ data: { projectId: half.id, participantId: (await db.participant.findFirstOrThrow({ where: { projectId: half.id } })).id, kind: "voice", text: "말씀" } });
  await db.project.update({ where: { id: half.id }, data: { status: "erased", erasedAt: old, hiddenAt: old } });
  await logEvent(half.id, "erase_copies_wanted", {});
  const done = await erasedVideo();
  await db.project.update({ where: { id: done.id }, data: { erasedAt: old } });
  const fresh = await erasedVideo();
  const only = [half.id, done.id, fresh.id];
  const file = put("10_Projects", "5_SayAndKeep", "_ai_runs", done.code, "clip_inputs", `${done.code}-S01-${Date.now()}.png`);

  // the backup is running: nothing of the copies is finished, the content is
  await eraseLib.eraseTick((x) => lines.push(x), { only, backupRunning: async () => true });
  assert.equal(await db.telling.count({ where: { projectId: half.id } }), 0);
  assert.equal(await db.event.count({ where: { projectId: half.id, type: "story_erased" } }), 1);
  assert.deepEqual([(await doneEvents(half.id)).length, (await doneEvents(done.id)).length], [0, 0]);
  assert.equal(lines.filter((x) => x.includes("30분 뒤 다시")).length, 2, "one story's failure does not stop the next");
  // tried again only after 30 minutes
  await eraseLib.eraseTick((x) => lines.push(x), { only, backupRunning: idle });
  assert.equal((await doneEvents(done.id)).length, 0);
  const now = Date.now;
  Date.now = () => now() + eraseLib.ERASE_RETRY_MS + 1000;
  try {
    await eraseLib.eraseTick((x) => lines.push(x), { only: [half.id, done.id], backupRunning: idle });
  } finally {
    Date.now = now;
  }
  assert.deepEqual([(await doneEvents(half.id)).length, (await doneEvents(done.id)).length], [1, 1]);
  assert.equal(existsSync(file), false);
  assert.equal((await doneEvents(fresh.id)).length, 0, "erased just now: the site is still at it");
});

test("the keep folder cannot be listed for want of keys: it is logged, what is known goes, and the erase finishes", async () => {
  const { id, keys } = await keptPart();
  await db.project.update({ where: { id }, data: { status: "erased", erasedAt: new Date(), hiddenAt: new Date() } });
  const before = process.env.DATABASE_URL;
  const error = console.error;
  const logged: string[] = [];
  const asked: string[] = [];
  console.error = (...x: unknown[]) => void logged.push(x.join(" "));
  process.env.DATABASE_URL = "postgresql://nobody@neon.invalid/none"; // only read by the check: the open local connection goes on
  try {
    assert.equal(await eraseContent(id, async (k) => void asked.push(k)), true);
  } finally {
    process.env.DATABASE_URL = before;
    console.error = error;
  }
  assert.equal(logged.filter((x) => x.includes("could not be listed")).length, 1);
  assert.deepEqual([...asked].sort(), [...keys, `keep_${id}/story-v1.pdf`].sort());
  assert.equal(await db.event.count({ where: { projectId: id, type: "story_erased" } }), 1);
});
