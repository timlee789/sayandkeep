import test from "node:test";
import assert from "node:assert/strict";

if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("drafts.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { db } from "./db";
import { createStory, openDraft, startDraft } from "./customer";
import { resumeDraft } from "./drafts";

async function account() {
  const phone = `+1555018${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(Date.now() % 1000).padStart(3, "0")}`;
  return db.account.create({ data: { phone, name: "draft test" } });
}

/** An unpaid video with something in it. */
async function written(accountId: string, videoKind: "pictures" | "clips") {
  const p = await createStory(accountId, { videoKind, steps7: true, status: videoKind === "clips" ? "clips_upload" : "look_confirm", topic: "만들던 것" });
  const who = await db.participant.findFirstOrThrow({ where: { projectId: p.id } });
  await db.telling.create({ data: { projectId: p.id, participantId: who.id, kind: "text", part: "story", text: "말씀" } });
  return p;
}

test("an unpaid story does not hold up 영상·사진 편집", async () => {
  const a = await account();
  const story = await written(a.id, "pictures");
  const link = await startDraft(a.id, "clips", "clips");
  assert.ok(link?.startsWith("/p/"));
  const edit = await openDraft(a.id, db, undefined, "clips");
  assert.equal(edit?.status, "clips_upload");
  assert.equal((await openDraft(a.id, db, undefined, "story"))?.id, story.id);
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: story.id } })).stoppedAt, null);
  // pressed again with nothing uploaded: the same one, not a second
  await startDraft(a.id, "clips", "clips");
  assert.equal(await db.project.count({ where: { accountId: a.id, videoKind: "clips" } }), 1);
});

test("an edit with something in it is asked about before another edit", async () => {
  const a = await account();
  await written(a.id, "clips");
  assert.equal(await startDraft(a.id, "clips", "clips"), null);
  assert.ok(await startDraft(a.id, "pictures", "story"));
});

test("an edit put aside comes back while a story is being written, but not beside another edit", async () => {
  const a = await account();
  const edit = await written(a.id, "clips");
  await db.project.update({ where: { id: edit.id }, data: { stoppedAt: new Date() } });
  await written(a.id, "pictures");
  assert.deepEqual(await resumeDraft(a.id, edit.id), { ok: true });
  await db.project.update({ where: { id: edit.id }, data: { stoppedAt: new Date() } });
  const other = await written(a.id, "clips");
  assert.deepEqual(await resumeDraft(a.id, edit.id), { other: other.id });
});
