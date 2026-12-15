import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as story.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("pick.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { db } from "../db";
import { eraseStory } from "../erase";
import { pickList, videoPath } from "./pick";
import { KEPT } from "./rules";
import { keepInProgress, startKeep } from "./story";
import { keepVideoState } from "./toVideo";

// eraseStory deletes files: only ever in a throw-away folder, no R2 or Blob keys here.
const dir = mkdtempSync(path.join(os.tmpdir(), "keep-pick-test-"));
process.env.UPLOAD_DIR = dir;
process.env.FILE_CACHE_DIR = path.join(dir, "_cache");
delete process.env.R2_KEEP_ACCESS_KEY_ID;
delete process.env.R2_KEEP_SECRET_ACCESS_KEY;
delete process.env.R2_ACCESS_KEY_ID;
delete process.env.R2_SECRET_ACCESS_KEY;
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;
test.after(() => rm(dir, { recursive: true, force: true }));

const uniq = () => `T${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

async function newAccount() {
  const phone = `+1555017${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(Date.now() % 1000).padStart(3, "0")}`;
  return db.account.create({ data: { phone, name: "pick test" } });
}

/** A keep part; `day` orders them by keptAt. */
async function part(accountId: string, o: { title?: string; day?: number; secs?: number; chars?: number; status?: string; root?: string; part?: number } = {}) {
  const status = o.status ?? KEPT;
  const p = await db.project.create({
    data: {
      code: uniq(), flow: "v9", accountId, service: "keep", steps7: true, status, paidAt: new Date(),
      keptAt: status === KEPT ? new Date(Date.UTC(2026, 10, o.day ?? 1, 17)) : null, keepSeriesId: o.root ?? null, keepPart: o.part ?? null,
      participants: { create: { role: "subject", name: "x" } },
    },
    include: { participants: true },
  });
  await db.telling.create({
    data: { projectId: p.id, participantId: p.participants[0].id, kind: "voice", part: "story", audioPath: `keep_${p.id}/a.m4a`, audioMime: "audio/mp4", durationSec: o.secs ?? 120 },
  });
  if (status === KEPT) {
    await db.draft.create({
      data: { projectId: p.id, version: 1, status: "approved", title: o.title ?? "제목", createdBy: "ai", checks: [], paragraphs: { create: [{ order: 0, text: "가".repeat(o.chars ?? 100), sources: [], showingIds: [] }] } },
    });
  }
  return p;
}

const ids = async (accountId: string) => (await pickList(accountId)).map((x) => x.id);

test("videoPath", () => {
  assert.equal(videoPath("story"), "/video?service=story");
  assert.equal(videoPath("talk"), "/video?service=talk");
});

test("pickList: kept parts, newest first, with title, day and length; nothing of another account", async () => {
  const a = await newAccount();
  const b = await newAccount();
  assert.deepEqual(await pickList(a.id), []);
  const old = await part(a.id, { title: "바닷가 집", day: 1, secs: 130 });
  const fresh = await part(a.id, { title: "학교", day: 5 });
  await part(a.id, { status: "telling" });
  const other = await part(b.id, { title: "남의 이야기" });
  assert.deepEqual(await pickList(a.id), [
    { id: fresh.id, title: "학교", part: null, keptAt: new Date(Date.UTC(2026, 10, 5, 17)), seconds: 120 },
    { id: old.id, title: "바닷가 집", part: null, keptAt: new Date(Date.UTC(2026, 10, 1, 17)), seconds: 130 },
  ]);
  assert.deepEqual(await ids(b.id), [other.id]);
});

test("pickList: the part number only when the title has more than one part", async () => {
  const a = await newAccount();
  const p1 = await part(a.id, { day: 1 });
  const p2 = await part(a.id, { day: 3, root: p1.id, part: 2 });
  const single = await part(a.id, { day: 2 });
  assert.deepEqual((await pickList(a.id)).map((x) => [x.id, x.part]), [[p2.id, 2], [single.id, null], [p1.id, 1]]);
});

test("pickList shows exactly the parts keepVideoState allows: 9:50 spoken fast yes, too long no", async () => {
  const a = await newAccount();
  const fast = await part(a.id, { day: 3, secs: 590, chars: 3500 }); // reads as 11:40
  const longVoice = await part(a.id, { day: 2, secs: 700 });
  const longText = await part(a.id, { day: 1, chars: 4600 });
  assert.deepEqual(await ids(a.id), [fast.id]);
  for (const [p, ok] of [[fast, true], [longVoice, false], [longText, false]] as const) assert.equal((await keepVideoState(a.id, p.id)).ok, ok);
});

test("pickList never shows an erased or hidden part", async () => {
  const a = await newAccount();
  const erased = await part(a.id, { day: 1 });
  const hidden = await part(a.id, { day: 2 });
  const stays = await part(a.id, { day: 3 });
  await eraseStory(a.id, erased.id, "keep");
  await db.project.update({ where: { id: hidden.id }, data: { hiddenAt: new Date() } });
  assert.deepEqual(await ids(a.id), [stays.id]);
});

test("pickList skips a part without approved text: keepToVideo would refuse it", async () => {
  const a = await newAccount();
  const noText = await part(a.id, { day: 2 });
  await db.draftParagraph.deleteMany({ where: { draft: { projectId: noText.id } } });
  await db.draft.deleteMany({ where: { projectId: noText.id } });
  const ok = await part(a.id, { day: 1 });
  assert.deepEqual(await ids(a.id), [ok.id]);
});

const wantOf = async (accountId: string) => {
  const open = await keepInProgress(accountId);
  assert.ok(open);
  return (await db.project.findUniqueOrThrow({ where: { id: open.id } })).wantVideo;
};

test("startKeep: a new story remembers the video wanted; a plain one has none", async () => {
  const a = await newAccount();
  await startKeep(a.id, undefined, "talk");
  assert.equal(await wantOf(a.id), "talk");
  const b = await newAccount();
  await startKeep(b.id);
  assert.equal(await wantOf(b.id), null);
});

test("startKeep: a plain start does not lose the wish of the story in progress; a new wish replaces it", async () => {
  const a = await newAccount();
  await startKeep(a.id, undefined, "story");
  await startKeep(a.id);
  assert.equal(await wantOf(a.id), "story");
  await startKeep(a.id, undefined, null);
  assert.equal(await wantOf(a.id), "story");
  await startKeep(a.id, undefined, "talk");
  assert.equal(await wantOf(a.id), "talk");
  assert.equal(await db.project.count({ where: { accountId: a.id } }), 1);
  // that story kept, the next plain one starts without a wish
  const open = await keepInProgress(a.id);
  await db.project.update({ where: { id: open!.id }, data: { status: KEPT, keptAt: new Date() } });
  await startKeep(a.id);
  assert.equal(await wantOf(a.id), null);
});

test("startKeep with the month used up: a story in progress still takes the wish, a new one is refused", async () => {
  const a = await newAccount();
  process.env.KEEP_MONTHLY_STORIES = "1";
  try {
    await startKeep(a.id);
    assert.ok("link" in (await startKeep(a.id, undefined, "story")));
    assert.equal(await wantOf(a.id), "story");
    await db.project.updateMany({ where: { accountId: a.id }, data: { status: KEPT, keptAt: new Date() } });
    assert.deepEqual(await startKeep(a.id, undefined, "story"), { full: true });
  } finally {
    delete process.env.KEEP_MONTHLY_STORIES;
  }
});
