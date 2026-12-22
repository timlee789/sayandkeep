import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as erase.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("photoGone.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { approveVideoFor } from "./autoApprove";
import { createStory } from "./customer";
import { db } from "./db";
import { logEvent } from "./flow";
import { PHOTO_KEEP_DAYS } from "./hours";
import { claimRemake, deleteLookPhoto, deletePhotoCopies, photoTick, photosLate, remakeBlocked } from "./photoGone";
import { WORK } from "./relay";
import { fileInfo, saveFile } from "./storage";
import { markTextSent } from "./texts";
import { brokenAlerts, photoAlerts } from "./timAlert";

const dir = mkdtempSync(path.join(os.tmpdir(), "photo-test-"));
process.env.UPLOAD_DIR = path.join(dir, "uploads");
process.env.FILE_CACHE_DIR = path.join(dir, "_cache");
process.env.WORK_ROOT = path.join(dir, "_work");
process.env.WORK_BACKUP_ROOT = path.join(dir, "_backup");
process.env.EXPORT_ROOT = path.join(dir, "_work", "10_Projects", "5_SayAndKeep");
if (!WORK().startsWith(os.tmpdir())) throw new Error("photoGone.test: the Work drive must be a temp folder");
delete process.env.VERCEL;
test.after(() => rm(dir, { recursive: true, force: true }));

const DAY = 24 * 3600 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const HOME = ["10_Projects", "5_SayAndKeep"];
const MIRROR = "Work_Backup";
const HISTORY = path.join("Work_Backup_History", "2026-12-20");
const there = async (key: string) => (await fileInfo(key)) !== null;
const tick = (id: string, running = false) => photoTick(() => {}, { only: [id], backupRunning: async () => running, retryMs: 0 });

function put(root: string, ...parts: string[]) {
  const f = path.join(root, ...parts);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, "x");
  return f;
}
const work = (...p: string[]) => put(WORK(), ...p);
const back = (...p: string[]) => put(process.env.WORK_BACKUP_ROOT!, ...p);
const jobs = () => readdirSync(path.join(WORK(), "30_Workflows", "Jobs", "inbox"));

async function drives() {
  for (const d of [WORK(), process.env.WORK_BACKUP_ROOT!, process.env.FILE_CACHE_DIR!]) await rm(d, { recursive: true, force: true });
  mkdirSync(path.join(WORK(), "30_Workflows", "Jobs", "inbox"), { recursive: true });
  mkdirSync(path.join(WORK(), ...HOME), { recursive: true });
  mkdirSync(path.join(process.env.WORK_BACKUP_ROOT!, MIRROR, ...HOME), { recursive: true });
  mkdirSync(path.join(process.env.WORK_BACKUP_ROOT!, HISTORY), { recursive: true });
}

/** A talking video with every kind of photo: face, a replaced face, [사진 넣기], a background, and the card made from the face. */
async function story(o: { status?: string; days?: number | null } = {}) {
  const phone = `+1555018${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
  const a = await db.account.create({ data: { phone, name: "photo test" } });
  const { id, code } = await createStory(a.id, { topic: "바다" });
  const sub = await db.participant.findFirstOrThrow({ where: { projectId: id } });
  const file = (mime = "image/jpeg") => saveFile(id, mime, Buffer.from(`${mime}${Math.random()}`));
  const photos = { look: await file(), oldLook: await file(), inserted: await file(), background: await file(), replacedBackground: await file(), card: await file("image/png") };
  const stays = { video: await file("video/mp4"), voice: await file("audio/webm"), drawn: await file("image/png"), aiBroll: await file(), clip: await file("video/mp4"), shownVideo: await file("video/mp4") };
  const show = (filePath: string, mime = "image/jpeg", familyOk: boolean | null = null) =>
    db.showing.create({ data: { projectId: id, participantId: sub.id, filePath, mime, originalName: "엄마.jpg", sizeBytes: 9, familyOk } });
  const look = await show(photos.look);
  await show(photos.oldLook, "image/jpeg", false);
  const inserted = await show(photos.inserted);
  await show(stays.shownVideo, "video/mp4");
  await db.telling.create({ data: { projectId: id, participantId: sub.id, kind: "voice", audioPath: stays.voice, text: "말씀" } });
  await db.clip.create({ data: { projectId: id, key: stays.clip, name: "a.mov", mime: "video/mp4", kind: "video" } });
  const draft = await db.draft.create({ data: { projectId: id, version: 1, status: "approved", createdBy: "ai", checks: [] } });
  const sc = await db.scenario.create({ data: { projectId: id, version: 1, status: "approved", draftId: draft.id, targetSec: 180, createdBy: "ai", checks: [] } });
  const scene = await db.scene.create({ data: { scenarioId: sc.id, order: 0, durationSec: 10, sound: "narration", visual: "바다", method: "ai_image", choice: "ai_image", showingIds: [], paragraphIds: [] } });
  const asset = (kind: string, source: string, filePath: string, status: string, tool: string | null = null) =>
    db.sceneAsset.create({ data: { sceneId: scene.id, kind, source, filePath, mime: "image/png", status, tool } });
  await asset("visual", "ai", stays.drawn, "ok");
  await asset("visual", "customer", photos.background, "ok", "background_photo");
  await asset("visual", "customer", photos.replacedBackground, "rejected", "background_photo");
  await asset("card", "ai", photos.card, "ok");
  const broll = { projectId: id, scenarioId: sc.id, sceneId: scene.id, sentence: 0, by: "ai" };
  await db.broll.create({ data: { ...broll, kind: "photo", showingId: inserted.id } });
  await db.broll.create({ data: { ...broll, kind: "ai", filePath: stays.aiBroll } });
  const days = o.days === undefined ? 8 : o.days;
  await db.project.update({
    where: { id },
    data: {
      status: o.status ?? "delivered", videoKind: "talking", making: "v4", createdAt: ago(20), picturesOkAt: ago(12), deliveredAt: days === null ? null : ago(days),
      lookPhotoId: look.id, talkCardPath: photos.card, autoVideoPath: stays.video,
    },
  });
  return { id, code, sceneId: scene.id, photos, stays };
}
const all = async (files: Record<string, string>, want: boolean) => {
  for (const [name, key] of Object.entries(files)) assert.equal(await there(key), want, `${name} ${want ? "stays" : "is deleted"}`);
};

test("the photos are kept 7 days", () => assert.equal(PHOTO_KEEP_DAYS, 7));

test("approving the video deletes no photo, and the 7 days start", async () => {
  await drives();
  const s = await story({ status: "video_customer_review", days: null });
  assert.equal(await approveVideoFor(s.id, "customer"), true);
  const p = await db.project.findUniqueOrThrow({ where: { id: s.id } });
  assert.equal(p.status, "delivered");
  assert.ok(p.deliveredAt);
  await all(s.photos, true);
  await tick(s.id);
  await all(s.photos, true);
});

test("one hour before the 7 days nothing goes; after them every photo goes, [사진 넣기] too, and nothing else", async () => {
  await drives();
  const s = await story({ days: PHOTO_KEEP_DAYS - 1 / 24 });
  await tick(s.id);
  await all(s.photos, true);
  await db.project.update({ where: { id: s.id }, data: { deliveredAt: ago(PHOTO_KEEP_DAYS + 0.001) } });
  await tick(s.id);
  await all(s.photos, false);
  await all(s.stays, true);
  const p = await db.project.findUniqueOrThrow({ where: { id: s.id } });
  assert.equal(p.status, "delivered");
  assert.equal(p.lookPhotoId, null);
  assert.equal(p.talkCardPath, null);
  assert.ok(p.lookPhotoGoneAt);
  assert.equal(p.autoVideoPath, s.stays.video);
  assert.deepEqual((await db.showing.findMany({ where: { projectId: s.id } })).map((x) => x.filePath), [s.stays.shownVideo]);
  const gone = await db.sceneAsset.findMany({ where: { sceneId: s.sceneId, status: "gone" } });
  assert.deepEqual(gone.map((x) => x.filePath).sort(), [s.photos.background, s.photos.replacedBackground, s.photos.card].sort());
  const done = await db.event.findFirstOrThrow({ where: { projectId: s.id, type: "photos_deleted" } });
  assert.deepEqual(done.detail, { photos: 3, backgrounds: 2, cards: 1 });
});

test("it is done once: a second run sends the PC nothing", async () => {
  await drives();
  const s = await story();
  await tick(s.id);
  assert.equal(jobs().length, 1);
  await tick(s.id);
  assert.equal(jobs().length, 1);
  assert.equal(await db.event.count({ where: { projectId: s.id, type: "photos_deleted" } }), 1);
});

test("a story being fixed or made again waits; the days count from the new delivery", async () => {
  await drives();
  const s = await story();
  for (const status of ["video_comment", "collecting_assets", "assets_ready", "video_rendering", "video_failed", "video_customer_review", "youtube_preparing", "youtube_failed"]) {
    await db.project.update({ where: { id: s.id }, data: { status } });
    await tick(s.id);
    await all(s.photos, true);
  }
  await db.project.update({ where: { id: s.id }, data: { status: "delivered" } });
  const job = await db.aiJob.create({ data: { projectId: s.id, sceneId: s.sceneId, provider: "comfyui", kind: "image", step: "face", prompt: "sea", seed: 1 } });
  await tick(s.id);
  await all(s.photos, true);
  await db.aiJob.update({ where: { id: job.id }, data: { step: "done" } });
  await db.project.update({ where: { id: s.id }, data: { deliveredAt: ago(1) } }); // delivered again yesterday
  await tick(s.id);
  await all(s.photos, true);
  await db.project.update({ where: { id: s.id }, data: { deliveredAt: ago(8) } });
  await tick(s.id);
  await all(s.photos, false);
});

test("a finished story with no deliveredAt, an erased one and an edited video (clips) are left alone", async () => {
  await drives();
  const noDate = await story({ status: "done", days: null });
  const erased = await story();
  await db.project.update({ where: { id: erased.id }, data: { erasedAt: new Date() } });
  const clips = await story();
  await db.project.update({ where: { id: clips.id }, data: { videoKind: "clips" } });
  for (const s of [noDate, erased, clips]) {
    await tick(s.id);
    await all(s.photos, true);
  }
});

test("the copies go from Work, its backup, the PC and this Mac; voices, drawings and other stories stay", async () => {
  await drives();
  const s = await story();
  const other = `${s.code}0`; // C1 is never C10
  const t = ago(9).getTime();
  const before = ago(30).getTime(); // an older story that had the same code
  const card = `sayandkeep-20261213-101010-${s.code}-S01-edit-ab12`;
  const drawn = `sayandkeep-20261213-111111-${s.code}-S01-edit-cd34`;
  await db.aiJob.create({ data: { projectId: s.id, sceneId: s.sceneId, provider: "comfyui", kind: "card", step: "done", prompt: "", seed: 1, runs: card } });
  await db.aiJob.create({ data: { projectId: s.id, sceneId: s.sceneId, provider: "comfyui", kind: "edit", step: "done", prompt: "", seed: 1, runs: drawn } });
  await logEvent(s.id, "package_exported", { dir: path.join(WORK(), ...HOME, `${s.code}_Story`), files: 3 });
  const gone: string[] = [];
  const stay: string[] = [];
  for (const at of [work, (...p: string[]) => back(MIRROR, ...p), (...p: string[]) => back(HISTORY, ...p)]) {
    const runs = [...HOME, "_ai_runs", s.code];
    gone.push(
      at(...runs, "ref_inputs", `${s.code}-S01-face-${t}.png`),
      at(...runs, "ref_inputs", `${s.code}-S01-${t}.png`), // the face photo the card is made from
      at(...runs, "talk_inputs", `${s.code}-S01-p01-${t}.png`),
      at(...runs, `20261213_${card}`, "files", "card.png"),
      at("30_Workflows", "Relay", "out", `${card}_files`, "card.png"),
      at(...HOME, `${s.code}_Story`, "02_Source", "S01_customer_1.jpg"),
      at(...HOME, `${s.code}_Story`, "02_Source", "S01_shot.jpg"),
    );
    stay.push(
      at(...runs, "talk_inputs", `${s.code}-S01-p01-${t}.wav`),
      at(...runs, "clip_inputs", `${s.code}-S01-${t}.png`),
      at(...runs, "ref_inputs", `${s.code}-S01-face-${before}.png`),
      at(...runs, `20261213_${drawn}`, "files", "a.png"),
      at(...HOME, "_ai_runs", other, "ref_inputs", `${other}-S01-face-${t}.png`),
      at(...HOME, `${s.code}_Story`, "02_Source", "S02_shot.jpg"), // Tim's own footage of another scene
      at(...HOME, `${s.code}_Story`, "02_Source", "S01_original_voice.webm"),
      at(...HOME, `${other}_Story`, "02_Source", "S01_customer_1.jpg"),
    );
  }
  gone.push(back(MIRROR, ...HOME, "_ai_runs", s.code, "ref_inputs", `._${s.code}-S01-face-${t}.png`));
  gone.push(put(process.env.FILE_CACHE_DIR!, s.id, "1-a.jpg"));
  await tick(s.id);
  for (const f of gone) assert.equal(existsSync(f), false, f);
  for (const f of stay) assert.equal(existsSync(f), true, f);
  const script = readFileSync(path.join(WORK(), "30_Workflows", "Jobs", "inbox", jobs()[0]), "utf8");
  const res = [...script.matchAll(/'(\^[^']+)' \| Remove-Item/g)].map((m) => new RegExp(m[1]));
  assert.equal(res.length, 2);
  for (const n of ["_ref.png", "_face_ref_a1b2c3.png", "_talk01_a1b2c3.png", ".png"]) assert.ok(res[0].test(`sayandkeep_${s.code}-S01${n}`), n);
  for (const n of ["_talk01_a1b2c3.wav", "_edit_a1b2c3.png", "_face_in_a1b2c3.png", "_i2v.mp4"]) assert.ok(!res[0].test(`sayandkeep_${s.code}-S01${n}`), n);
  assert.ok(!res[0].test(`sayandkeep_${other}-S01_ref.png`));
  assert.ok(res[1].test(`${s.code}-S01_edit_00001_.png`));
  assert.ok(script.includes("LastWriteTimeUtc -ge $since"));
});

test("copies that cannot be reached now are tried again until they are gone", async () => {
  await drives();
  const s = await story();
  const f = back(MIRROR, ...HOME, "_ai_runs", s.code, "ref_inputs", `${s.code}-S01-face-${ago(9).getTime()}.png`);
  await tick(s.id, true); // the backup is running
  await all(s.photos, false);
  assert.equal(existsSync(f), true);
  assert.equal(await db.event.count({ where: { projectId: s.id, type: "photo_copies_deleted" } }), 0);
  await tick(s.id);
  assert.equal(existsSync(f), false);
  assert.equal(await db.event.count({ where: { projectId: s.id, type: "photo_copies_deleted" } }), 1);
});

test("a photo the storage cannot delete is not called deleted, and is tried again", async () => {
  await drives();
  const s = await story();
  const abs = path.join(process.env.UPLOAD_DIR!, s.photos.background);
  await rm(abs);
  mkdirSync(abs); // a delete that fails
  await tick(s.id);
  assert.equal(await db.event.count({ where: { projectId: s.id, type: "photos_deleted" } }), 0);
  assert.equal(await db.sceneAsset.count({ where: { filePath: s.photos.background, status: "ok" } }), 1);
  await all({ look: s.photos.look }, false);
  assert.equal(await claimRemake(s.id), false); // half deleted: never put together from what is left
  await rm(abs, { recursive: true });
  await tick(s.id);
  assert.equal(await db.event.count({ where: { projectId: s.id, type: "photos_deleted" } }), 1);
  await all(s.photos, false);
});

test("Tim is told of a photo a day late, not of a story being fixed", async () => {
  await drives();
  const late = await story({ days: PHOTO_KEEP_DAYS + 1.1 });
  const today = await story({ days: PHOTO_KEEP_DAYS + 0.5 });
  const fixing = await story({ days: PHOTO_KEEP_DAYS + 5, status: "video_comment" });
  const ids = await photosLate();
  assert.ok(ids.includes(late.id));
  assert.ok(!ids.includes(today.id));
  assert.ok(!ids.includes(fixing.id));
  const told: string[] = [];
  const tell = (title: string) => void told.push(title);
  await brokenAlerts(tell, [late.id, today.id, fixing.id]);
  assert.equal(told.length, 0); // brokenAlerts runs every 10 seconds: the photos are not looked up there (Neon quota)
  for (let i = 0; i < 2; i++) await photoAlerts(tell, [late.id, today.id, fixing.id]);
  assert.deepEqual(told, [`⚠️ 사진 지우기가 늦어요 · ${late.code}`]); // once
  await tick(late.id);
  assert.ok(!(await photosLate()).includes(late.id));
});

test("[사진 지금 지우기] deletes the face photo at once and only it; while the video is put together it is refused", async () => {
  await drives();
  const s = await story({ days: 1 });
  await db.project.update({ where: { id: s.id }, data: { status: "video_rendering" } });
  assert.deepEqual(await deleteLookPhoto(s.id, "tim"), { ok: false, reason: "busy" });
  await all(s.photos, true);
  await db.project.update({ where: { id: s.id }, data: { status: "delivered" } });
  const card = work(...HOME, "_ai_runs", s.code, "talk_inputs", `${s.code}-S01-p01-${ago(9).getTime()}.png`);
  assert.deepEqual(await deleteLookPhoto(s.id, "tim"), { ok: true });
  const { look, ...rest } = s.photos;
  await all({ look }, false);
  await all(rest, true);
  await tick(s.id); // the copies: only the face photo's
  assert.equal(existsSync(card), true);
  await db.project.update({ where: { id: s.id }, data: { deliveredAt: ago(8) } });
  await tick(s.id);
  await all(s.photos, false);
  assert.equal(existsSync(card), false);
});

test("a finished video whose text Tim has not sent yet keeps its photos, and is not called late", async () => {
  await drives();
  const s = await story({ days: PHOTO_KEEP_DAYS + 5 });
  const text = await db.textTodo.create({ data: { projectId: s.id, kind: "video_ready" } });
  await tick(s.id);
  await all(s.photos, true);
  assert.ok(!(await photosLate()).includes(s.id));
  await markTextSent(text.id);
  await tick(s.id);
  await all(s.photos, true); // the days start when it is sent
  await db.project.update({ where: { id: s.id }, data: { deliveredAt: ago(PHOTO_KEEP_DAYS + 1) } });
  await tick(s.id);
  await all(s.photos, false);
});

test("a talking video cannot be made again without its photos; before that it can", async () => {
  await drives();
  const s = await story();
  assert.equal(await remakeBlocked(s.id), false);
  await tick(s.id);
  assert.equal(await remakeBlocked(s.id), true);
  assert.equal(await claimRemake(s.id), false);
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: s.id } })).status, "delivered");
});

test("a picture story whose background photo was in the video cannot be made again, until a new picture is there", async () => {
  await drives();
  const s = await story();
  await db.project.update({ where: { id: s.id }, data: { videoKind: "pictures", talkCardPath: null, lookPhotoId: null } });
  await db.broll.deleteMany({ where: { projectId: s.id } });
  await tick(s.id);
  assert.equal(await claimRemake(s.id), false);
  await db.sceneAsset.create({ data: { sceneId: s.sceneId, kind: "visual", source: "tim", filePath: s.stays.drawn, mime: "image/png", status: "ok" } });
  assert.equal(await claimRemake(s.id), true);
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: s.id } })).status, "video_rendering");
});

test("a picture story that used the face photo only for drawing, or a background turned down, can be made again", async () => {
  await drives();
  const s = await story();
  await db.project.update({ where: { id: s.id }, data: { videoKind: "pictures", talkCardPath: null } });
  await db.broll.deleteMany({ where: { projectId: s.id } });
  await db.sceneAsset.updateMany({ where: { filePath: s.photos.background }, data: { status: "rejected" } });
  await tick(s.id);
  await all({ look: s.photos.look, background: s.photos.background }, false);
  assert.equal(await claimRemake(s.id), true);
});

test("made again and deleted at the same moment: only one of the two happens", async () => {
  await drives();
  for (let i = 0; i < 6; i++) {
    const s = await story();
    const [made] = await Promise.all([claimRemake(s.id), tick(s.id)]);
    await all(s.photos, made);
  }
});

test("the copies wait while the video is put together", async () => {
  await drives();
  const s = await story();
  const f = back(MIRROR, ...HOME, "_ai_runs", s.code, "ref_inputs", `${s.code}-S01-face-${ago(9).getTime()}.png`);
  await tick(s.id, true); // the backup is running: its copy is left for later
  assert.equal(existsSync(f), true);
  await db.project.update({ where: { id: s.id }, data: { status: "video_rendering" } });
  await tick(s.id);
  assert.equal(existsSync(f), true);
  await db.project.update({ where: { id: s.id }, data: { status: "delivered" } });
  await tick(s.id);
  assert.equal(existsSync(f), false);
});

test("a local database never deletes photos on the real drives or the PC", async () => {
  await drives();
  const s = await story();
  const f = work(...HOME, "_ai_runs", s.code, "ref_inputs", `${s.code}-S01-face-${ago(9).getTime()}.png`);
  const root = process.env.WORK_BACKUP_ROOT;
  delete process.env.WORK_BACKUP_ROOT; // the real backup drive
  try {
    await assert.rejects(deletePhotoCopies(s.id, { all: true, backupRunning: async () => false }), /development database/);
  } finally {
    process.env.WORK_BACKUP_ROOT = root;
  }
  assert.equal(existsSync(f), true); // refused before the first delete
  assert.deepEqual(jobs(), []);
});
