import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as erase.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("stopped.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { db } from "./db";
import * as autoEdit from "./autoEdit";
import { logEvent } from "./flow";
import * as makeV4 from "./makeV4";
import * as ownVoice from "./ownVoice";
import { cutVoice } from "./ownVoice";
import { saveFile } from "./storage";
import * as timAlert from "./timAlert";

/**
 * Where a paid story must stop and tell Tim instead of going on wrongly or in silence: a real voice not found in the
 * recording, scenes that cannot be prepared, an erase that does not finish, money for an erased story.
 * No AI, speech-to-text, Typecast or alert call: no keys here, and the alerts go to a list.
 */
const dir = mkdtempSync(path.join(os.tmpdir(), "stopped-test-"));
process.env.UPLOAD_DIR = dir;
process.env.FILE_CACHE_DIR = path.join(dir, "_cache");
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "ELEVENLABS_API_KEY", "TYPECAST_API_KEY", "STT_PROVIDER", "STRIPE_SECRET_KEY", "NTFY_TOPIC", "BLOB_READ_WRITE_TOKEN", "VERCEL", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_KEEP_ACCESS_KEY_ID", "R2_KEEP_SECRET_ACCESS_KEY"]) delete process.env[k];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown) => {
  throw new Error(`unexpected call: ${url}`);
}) as typeof fetch;
const made: string[] = [];
test.after(async () => {
  globalThis.fetch = realFetch;
  // nothing left that a development worker would pick up
  await db.project.updateMany({ where: { id: { in: made }, erasedAt: null }, data: { status: "canceled", canceledAt: new Date() } });
  await rm(dir, { recursive: true, force: true });
});

const QUOTE = "아버지는 새벽마다 배를 타고 나가셨어요.";
/** A 41-second recording. */
const recording = () => {
  const f = path.join(dir, "long.m4a");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=300:duration=41", "-c:a", "aac", f]);
  return readFileSync(f);
};

/** A paid story with one title-card scene in the customer's real voice, and an approved text. */
async function story(status: string, o: { steps7?: boolean; voice?: string; text?: string; clip?: [number, number] } = {}) {
  const p = await db.project.create({
    data: {
      code: `ST${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, flow: "v9", service: "story", videoKind: "pictures", steps7: o.steps7 ?? true, making: "v4", status, paidAt: new Date(), narrationVoice: o.voice ?? "typecast",
      participants: { create: { role: "subject", name: "고객" } },
      drafts: { create: { version: 1, status: "approved", kind: "own", title: "바다", createdBy: "ai", checks: [], paragraphs: { create: [{ order: 0, text: o.text ?? `어릴 때 우리 집은 바닷가에 있었어요. ${QUOTE}`, sources: [], showingIds: [] }] } } },
    },
    include: { participants: true, drafts: true },
  });
  made.push(p.id);
  const t = await db.telling.create({
    data: { projectId: p.id, participantId: p.participants[0].id, kind: "voice", part: "story", audioPath: await saveFile(p.id, "audio/mp4", recording()), audioMime: "audio/mp4", durationSec: 41, text: QUOTE },
  });
  const sc = await db.scenario.create({ data: { projectId: p.id, version: 1, status: "approved", draftId: p.drafts[0].id, targetSec: 60, createdBy: "ai", checks: [] } });
  const scene = await db.scene.create({
    data: {
      scenarioId: sc.id, order: 0, durationSec: 4, sound: "original", originalTellingId: t.id, originalQuote: QUOTE, narration: "", visual: "바다", method: "title_card", choice: "title_card", showingIds: [], paragraphIds: [],
      ...(o.clip ? { clipTellingId: t.id, clipStartSec: o.clip[0], clipEndSec: o.clip[1] } : {}),
    },
  });
  return { id: p.id, code: p.code, scene: scene.id, telling: t.id };
}
/** Speech-to-text that answers with these words (none: it heard nothing); counts how often it is asked. */
function hears(text: string) {
  const asked = { n: 0 };
  const words = text.split(" ").filter(Boolean).map((w, i) => ({ w, s: 1 + i * 0.5, e: 1.4 + i * 0.5 }));
  return { asked, hear: async () => (asked.n++, { text, words, model: "test" }) };
}
const OTHER = "오늘은 날씨가 참 좋아서 시장에 다녀왔습니다";
const sceneOf = (id: string) => db.scene.findUniqueOrThrow({ where: { id } });
const statusOf = async (id: string) => (await db.project.findUniqueOrThrow({ where: { id } })).status;
/** The alerts Tim gets for these stories. */
async function alerts(...ids: string[]) {
  const said: string[] = [];
  await timAlert.brokenAlerts((title) => void said.push(title), ids);
  return said;
}

test("the video never plays the whole recording: a real voice without its place stops the video, and Tim is told once", async () => {
  const s = await story("video_rendering");
  await autoEdit.renderAutoVideo(s.id);
  assert.equal(await db.event.count({ where: { projectId: s.id, type: "video_rendered" } }), 0, JSON.stringify((await db.event.findFirst({ where: { projectId: s.id, type: "video_rendered" } }))?.detail));
  assert.equal(await statusOf(s.id), "video_failed");
  assert.deepEqual(await alerts(s.id), [`⚠️ 영상 엮기가 멈췄어요 · ${s.code}`]);
  assert.deepEqual(await alerts(s.id), []);
});

test("a real voice with its place is still cut and played", async () => {
  const s = await story("video_rendering", { clip: [2, 5] });
  await autoEdit.renderAutoVideo(s.id);
  const done = await db.event.findFirstOrThrow({ where: { projectId: s.id, type: "video_rendered" } });
  assert.ok((done.detail as { seconds: number }).seconds < 8, JSON.stringify(done.detail));
});

test("a scene without its picture stops the video: never a card with its number instead", async () => {
  const s = await story("video_rendering", { clip: [2, 5] });
  await db.scene.update({ where: { id: s.scene }, data: { method: "ai_image", choice: "ai_image" } });
  await autoEdit.renderAutoVideo(s.id);
  assert.equal(await statusOf(s.id), "video_failed");
  const e = await db.event.findFirstOrThrow({ where: { projectId: s.id, type: "video_failed" } });
  assert.match(JSON.stringify(e.detail), /장면 1: 그림이 없어요/);
});

test("realVoice: the part, none, or a stop", () => {
  const s = { order: 2, sound: "original", originalTellingId: "t", originalQuote: "말", clipTellingId: "t", clipStartSec: 1, clipEndSec: 2 } as Parameters<typeof autoEdit.realVoice>[0];
  const t = [{ id: "t", audioPath: "a/b.m4a" }];
  assert.deepEqual(autoEdit.realVoice(s, t), { file: "a/b.m4a", start: 1, end: 2 });
  assert.equal(autoEdit.realVoice({ ...s, sound: "narration" }, t), null);
  assert.equal(autoEdit.realVoice({ ...s, sound: "music" }, t), null);
  for (const bad of [{ clipTellingId: null }, { clipTellingId: "other" }, { clipStartSec: null }, { clipEndSec: null }, { clipEndSec: 1 }, { originalTellingId: null }]) assert.throws(() => autoEdit.realVoice({ ...s, ...bad }, t), JSON.stringify(bad));
  assert.throws(() => autoEdit.realVoice(s, [{ id: "t", audioPath: null }]));
});

test("7-step narrator story: a real voice not found is read by the narrator, before the Typecast step", async () => {
  const s = await story("voice_cutting");
  const r = await cutVoice(s.id, hears(OTHER).hear); // words came back, without the quote
  assert.equal(r?.missing, 1);
  const x = await sceneOf(s.scene);
  assert.deepEqual([x.sound, x.narration, x.originalTellingId, x.originalQuote], ["narration", QUOTE, null, null]);
  assert.equal(await statusOf(s.id), "collecting_assets");
  const { collectProgress } = await import("./collect");
  assert.equal((await collectProgress(s.id))!.rows[0].narration, "waiting_tim"); // what the Typecast step looks for
});

test("not approved text is never given to the narrator: the story stops and Tim is told once, however often it is tried", async () => {
  const s = await story("voice_cutting", { text: "다른 글이에요." });
  await db.event.create({ data: { projectId: s.id, type: "making_started" } });
  await assert.rejects(() => cutVoice(s.id, hears(OTHER).hear), /not approved text/);
  assert.equal((await sceneOf(s.scene)).sound, "original");
  assert.equal(await statusOf(s.id), "voice_cutting");
  assert.deepEqual(await alerts(s.id), [`⚠️ 목소리 나누기가 멈췄어요 · ${s.code}`]);
  await assert.rejects(() => cutVoice(s.id, hears(OTHER).hear));
  assert.deepEqual(await alerts(s.id), []);
});

test("speech-to-text down or no words at all: the real voice is kept, it is tried again and Tim is told; when it is back the voice is cut", async () => {
  const s = await story("voice_cutting");
  await db.event.create({ data: { projectId: s.id, type: "making_started" } });
  const down = async () => {
    throw new Error("503");
  };
  for (const hear of [down, async () => null, hears("").hear]) {
    await assert.rejects(() => cutVoice(s.id, hear), /no words/);
    const x = await sceneOf(s.scene);
    assert.deepEqual([x.sound, x.narration, x.originalTellingId, x.originalQuote], ["original", "", s.telling, QUOTE]);
    assert.equal(await statusOf(s.id), "voice_cutting");
  }
  assert.deepEqual(await alerts(s.id), [`⚠️ 목소리 나누기가 멈췄어요 · ${s.code}`]);
  const back = hears(QUOTE);
  assert.equal((await cutVoice(s.id, back.hear))?.clips, 1);
  assert.equal(back.asked.n, 1);
  assert.equal((await sceneOf(s.scene)).clipTellingId, s.telling);
});

test("one recording without words: the other scenes are done, and only that recording is asked again", async () => {
  const s = await story("voice_cutting");
  const scene = await sceneOf(s.scene);
  const good = await db.telling.findUniqueOrThrow({ where: { id: s.telling } });
  const silent = await db.telling.create({ data: { projectId: s.id, participantId: good.participantId, kind: "voice", part: "story", audioPath: await saveFile(s.id, "audio/webm", recording()), audioMime: "audio/webm", durationSec: 41, createdAt: new Date(good.createdAt.getTime() - 1000) } });
  const second = await db.scene.create({ data: { scenarioId: scene.scenarioId, order: 1, durationSec: 4, sound: "original", originalTellingId: silent.id, originalQuote: "어릴 때 우리 집은 바닷가에 있었어요.", narration: "", visual: "집", method: "title_card", choice: "title_card", showingIds: [], paragraphIds: [] } });
  const asked: string[] = [];
  const hear = async (_audio: Buffer, mime: string) => {
    asked.push(mime);
    return mime === "audio/webm" ? null : hears(QUOTE).hear();
  };
  await assert.rejects(() => cutVoice(s.id, hear), /no words/);
  assert.equal((await sceneOf(s.scene)).clipTellingId, s.telling);
  assert.equal((await sceneOf(second.id)).sound, "original");
  asked.length = 0;
  await assert.rejects(() => cutVoice(s.id, hear), /no words/);
  assert.deepEqual(asked, ["audio/webm"]);
});

test("the voice cutting is not tried without a limit: 6 times in 24 hours, 30 times in all, anew when the making starts again", async () => {
  const s = await story("voice_cutting");
  const gone = await story("voice_cutting");
  await db.project.update({ where: { id: gone.id }, data: { canceledAt: new Date() } });
  const listed = async (id = s.id) => (await ownVoice.voicesToCut()).some((p) => p.id === id);
  const ago = (h: number) => new Date(Date.now() - h * 3600_000);
  const failed = (n: number, at: Date) => db.event.createMany({ data: Array.from({ length: n }, () => ({ projectId: s.id, type: "voice_cut_failed", createdAt: at })) });
  await db.event.create({ data: { projectId: s.id, type: "making_started", createdAt: ago(200) } });
  assert.deepEqual([await listed(), await listed(gone.id)], [true, false]);
  await failed(5, ago(1));
  assert.equal(await listed(), true);
  await failed(1, ago(1));
  assert.equal(await listed(), false); // 6 in 24 hours
  await db.event.updateMany({ where: { projectId: s.id, type: "voice_cut_failed" }, data: { createdAt: ago(30) } });
  assert.equal(await listed(), true); // the next day
  await failed(24, ago(50));
  assert.equal(await listed(), false); // 30 in all
  await logEvent(s.id, "making_started");
  assert.equal(await listed(), true);
});

test("처음 녹음 그대로 still asks the customer to read what is not found", async () => {
  const s = await story("voice_cutting", { voice: "self_original" });
  const r = await cutVoice(s.id);
  assert.equal(r?.left, 1);
  assert.equal(await statusOf(s.id), "reading");
  assert.equal((await sceneOf(s.scene)).sound, "original");
});

test("an older story (not 7-step) is left as it is by the cut; the video then stops", async () => {
  const s = await story("voice_cutting", { steps7: false });
  await cutVoice(s.id);
  assert.equal((await sceneOf(s.scene)).sound, "original");
});

test("preparing that was cut off: canceled and erased stories are left alone; a failure is told to Tim once", async () => {
  const old = new Date(Date.now() - 3600_000);
  const s = await story("scene_preparing");
  const gone = await story("scene_preparing");
  const erased = await story("scene_preparing");
  await db.project.update({ where: { id: gone.id }, data: { canceledAt: old } });
  await db.project.update({ where: { id: erased.id }, data: { erasedAt: new Date(), hiddenAt: new Date() } });
  await db.$executeRaw`UPDATE "Project" SET "updatedAt" = ${old} WHERE id IN (${s.id}, ${gone.id}, ${erased.id})`;
  const ids = (await makeV4.stalePreparations()).map((p) => p.id);
  assert.deepEqual([s.id, gone.id, erased.id].map((id) => ids.includes(id)), [true, false, false]);

  const broken = async () => {
    throw new Error("the pictures could not be planned");
  };
  for (let i = 0; i < 3; i++) await assert.rejects(() => makeV4.prepareAgain(s.id, broken));
  assert.equal(await db.event.count({ where: { projectId: s.id, type: "prepare_failed" } }), 1);
  assert.deepEqual(await alerts(s.id), [`⚠️ 장면 준비가 멈췄어요 · ${s.code}`]);
  assert.deepEqual(await alerts(s.id), []);
});

test("pictures that could not be queued after the status moved on: Tim is told once", async () => {
  for (const status of ["reading", "voice_cutting", "collecting_assets"]) {
    const s = await story("scene_preparing");
    // as prepareV4 does: the status and making_started first, then the pictures
    const half = async (id: string) => {
      await db.project.update({ where: { id }, data: { status } });
      await logEvent(id, "making_started");
      throw new Error("the pictures could not be queued");
    };
    await assert.rejects(() => makeV4.prepareAgain(s.id, half));
    assert.deepEqual(await alerts(s.id), [`⚠️ 장면 준비가 멈췄어요 · ${s.code}`], status);
    assert.deepEqual(await alerts(s.id), [], status);
    // the customer reading on does not bring the pictures: still the same one alert, and no new one
    await logEvent(s.id, "reading_done");
    assert.deepEqual(await alerts(s.id), [], status);
  }
  // the same cause before and after the status moved on: the second is the one nobody tries again
  const s = await story("scene_preparing");
  const fail = async () => {
    throw new Error("down");
  };
  await assert.rejects(() => makeV4.prepareAgain(s.id, fail));
  assert.equal((await alerts(s.id)).length, 1);
  await assert.rejects(() =>
    makeV4.prepareAgain(s.id, async (id) => {
      await db.project.update({ where: { id }, data: { status: "collecting_assets" } });
      await logEvent(id, "making_started");
      await fail();
    }),
  );
  assert.equal((await alerts(s.id)).length, 1);
  assert.deepEqual(await alerts(s.id), []);
});

test("no alert when the story went on normally after the failed preparing", async () => {
  for (const how of ["prepared again", "pictures queued by hand"]) {
    for (const status of ["reading", "voice_cutting", "collecting_assets"]) {
      const s = await story("scene_preparing");
      await assert.rejects(() =>
        makeV4.prepareAgain(s.id, async () => {
          throw new Error("down");
        }),
      );
      await db.project.update({ where: { id: s.id }, data: { status } });
      if (how === "prepared again") await makeV4.prepareAgain(s.id, async (id) => logEvent(id, "making_started"));
      else await db.aiJob.create({ data: { projectId: s.id, sceneId: s.scene, provider: "comfyui", kind: "image", step: "done", prompt: "sea", seed: 1 } });
      assert.deepEqual(await alerts(s.id), [], `${how}, ${status}`);
    }
  }
});

test("prepareV4 does nothing for a canceled or an erased story", async () => {
  for (const data of [{ canceledAt: new Date() }, { erasedAt: new Date() }]) {
    const s = await story("scene_preparing");
    await db.project.update({ where: { id: s.id }, data });
    await makeV4.prepareV4(s.id);
    assert.equal(await statusOf(s.id), "scene_preparing");
    assert.equal(await db.event.count({ where: { projectId: s.id, type: "making_started" } }), 0);
    await db.project.update({ where: { id: s.id }, data: { status: "canceled" } });
  }
});

test("an erase not finished after 24 hours is told to Tim once; money for an erased story each time", async () => {
  const day = 24 * 3600_000;
  const late = await story("erased");
  const soon = await story("erased");
  const copies = await story("erased");
  for (const [s, age] of [[late, day + 60_000], [soon, day - 600_000], [copies, day + 60_000]] as const) await db.project.update({ where: { id: s.id }, data: { erasedAt: new Date(Date.now() - age), hiddenAt: new Date() } });
  await logEvent(copies.id, "story_erased", { files: 1 });
  await logEvent(copies.id, "erase_copies_wanted", {});
  const ids = [late.id, soon.id, copies.id];
  assert.deepEqual((await alerts(...ids)).sort(), [late, copies].map((s) => `⚠️ 지우기가 끝나지 않았어요 · ${s.code}`).sort());
  assert.deepEqual(await alerts(...ids), []);

  for (const cents of [2900, 900]) await logEvent(soon.id, "paid_after_erase", { cents });
  const said: string[] = [];
  await timAlert.brokenAlerts((_t, body) => void said.push(body), [soon.id]);
  assert.equal(said.length, 2);
  assert.ok(said[0].startsWith("$29.00") && said[1].startsWith("$9.00"));
  assert.deepEqual(await alerts(soon.id), []);
  // nothing for the dev worker to finish
  for (const id of ids) await (await import("./erase")).eraseContent(id);
  await logEvent(copies.id, "erase_copies_done", {});
});
