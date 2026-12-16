import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as story.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("series.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { db } from "../db";
import { keepUsage, keepApprove, startKeep } from "./story";
import { BUSY, startNextPart, seriesRoot, nextPartNo, seriesTitle } from "./series";
import { KEPT } from "./rules";

const uniq = () => `T${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

async function newAccount() {
  const phone = `+1555018${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(Date.now() % 1000).padStart(3, "0")}`;
  return db.account.create({ data: { phone, name: "series test" } });
}

/** A keep story row; `part`/`root` make it part 2 or 3 of a title. */
async function part(accountId: string, o: { status?: string; part?: number; root?: string; title?: string } = {}) {
  const status = o.status ?? KEPT;
  const p = await db.project.create({
    data: {
      participants: { create: { role: "subject", name: "x" } },
      code: uniq(), flow: "v9", accountId, service: "keep", steps7: true, status, paidAt: new Date(), topic: o.title ?? null,
      keptAt: status === KEPT ? new Date() : null, keepSeriesId: o.root ?? null, keepPart: o.part ?? null,
    },
  });
  if (o.title) await db.draft.create({ data: { projectId: p.id, version: 1, status: "approved", title: o.title, createdBy: "ai", checks: [] } });
  return p;
}

test("seriesRoot is part 1's id", () => {
  assert.equal(seriesRoot({ id: "a", keepSeriesId: null }), "a");
  assert.equal(seriesRoot({ id: "b", keepSeriesId: "a" }), "a");
});

test("next part needs the previous part kept", async () => {
  const a = await newAccount();
  const p1 = await part(a.id, { status: "telling", title: "첫 제목" });
  assert.deepEqual(await startNextPart(a.id, p1.id), { error: "앞 편을 간직한 뒤에 이어서 말씀하실 수 있어요." });
  assert.equal(await nextPartNo(a.id, p1.id), null);
});

test("part 2 links to part 1", async () => {
  const a = await newAccount();
  const p1 = await part(a.id, { title: "우리 집 이야기" });
  assert.equal(await nextPartNo(a.id, p1.id), 2);
  const r = await startNextPart(a.id, p1.id);
  assert.ok("link" in r && r.link.startsWith("/p/"));
  const p2 = await db.project.findFirstOrThrow({ where: { accountId: a.id, keepSeriesId: p1.id } });
  assert.equal(p2.service, "keep");
  assert.equal(p2.keepPart, 2);
  assert.equal(p2.status, "telling");
  assert.notEqual(p2.paidAt, null);
  assert.equal(p2.topic, "우리 집 이야기");
  assert.equal(await db.event.count({ where: { projectId: p2.id, type: "keep_part_started" } }), 1);
  // asked again while part 2 is being told: the same story
  const again = await startNextPart(a.id, p1.id);
  assert.ok("link" in again && again.link.startsWith("/p/"));
  assert.equal(await db.project.count({ where: { accountId: a.id } }), 2);
});

test("the next part carries the video wanted from the part before it; without one it has none", async () => {
  const a = await newAccount();
  const p1 = await part(a.id, { title: "제목" });
  await db.project.update({ where: { id: p1.id }, data: { wantVideo: "talk" } });
  assert.ok("link" in (await startNextPart(a.id, p1.id)));
  const p2 = await db.project.findFirstOrThrow({ where: { accountId: a.id, keepPart: 2 } });
  assert.equal(p2.wantVideo, "talk");
  const b = await newAccount();
  const q1 = await part(b.id, { title: "제목" });
  assert.ok("link" in (await startNextPart(b.id, q1.id)));
  assert.equal((await db.project.findFirstOrThrow({ where: { accountId: b.id, keepPart: 2 } })).wantVideo, null);
});

test("part 3 starts from part 2 (any kept part of the title), then no fourth part", async () => {
  const a = await newAccount();
  const p1 = await part(a.id, { title: "제목" });
  const p2 = await part(a.id, { root: p1.id, part: 2 });
  assert.equal(await nextPartNo(a.id, p1.id), 3);
  const r = await startNextPart(a.id, p2.id);
  assert.ok("link" in r);
  const p3 = await db.project.findFirstOrThrow({ where: { accountId: a.id, keepPart: 3 } });
  assert.equal(p3.keepSeriesId, p1.id);
  await db.project.update({ where: { id: p3.id }, data: { status: KEPT, keptAt: new Date() } });
  assert.deepEqual(await startNextPart(a.id, p1.id), { error: "한 제목에 3편까지 말씀하실 수 있어요." });
  assert.equal(await nextPartNo(a.id, p1.id), null);
});

test("no fourth part", async () => {
  const a = await newAccount();
  const p1 = await part(a.id, { title: "제목" });
  await part(a.id, { root: p1.id, part: 2 });
  await part(a.id, { root: p1.id, part: 3 });
  assert.deepEqual(await startNextPart(a.id, p1.id), { error: "한 제목에 3편까지 말씀하실 수 있어요." });
});

test("parts do not use the month", async () => {
  const a = await newAccount();
  process.env.KEEP_MONTHLY_STORIES = "1";
  try {
    const p1 = await part(a.id, { title: "제목" });
    const r = await startNextPart(a.id, p1.id);
    assert.ok("link" in r);
    assert.deepEqual(await keepUsage(a.id), { used: 1, limit: 1 });
  } finally {
    delete process.env.KEEP_MONTHLY_STORIES;
  }
});

test("another account cannot continue; hidden or non-keep stories are not found", async () => {
  const a = await newAccount();
  const b = await newAccount();
  const p1 = await part(a.id, { title: "제목" });
  const notFound = { error: "이 이야기를 찾을 수 없어요." };
  assert.deepEqual(await startNextPart(b.id, p1.id), notFound);
  assert.equal(await db.project.count({ where: { accountId: b.id } }), 0);
  const hidden = await part(a.id);
  await db.project.update({ where: { id: hidden.id }, data: { hiddenAt: new Date() } });
  assert.deepEqual(await startNextPart(a.id, hidden.id), notFound);
  const video = await db.project.create({ data: { code: uniq(), flow: "v9", accountId: a.id, service: "story", status: KEPT } });
  assert.deepEqual(await startNextPart(a.id, video.id), notFound);
  assert.deepEqual(await startNextPart(a.id, "nope"), notFound);
});

test("seriesTitle: latest approved draft of part 1, else the fallback", async () => {
  const a = await newAccount();
  const p1 = await part(a.id);
  assert.equal(await seriesTitle(p1.id), "나의 이야기");
  await db.draft.create({ data: { projectId: p1.id, version: 1, status: "approved", title: "옛 제목", createdBy: "ai", checks: [] } });
  await db.draft.create({ data: { projectId: p1.id, version: 2, status: "approved", title: "새 제목", createdBy: "ai", checks: [] } });
  assert.equal(await seriesTitle(p1.id), "새 제목");
});

test("keepApprove gives part 2 the series title", async () => {
  const a = await newAccount();
  const p1 = await part(a.id, { title: "시리즈 제목" });
  const p2 = await part(a.id, { status: "reading", root: p1.id, part: 2 });
  await db.draft.create({ data: { projectId: p2.id, version: 1, status: "customer_review", title: "다른 제목", createdBy: "ai", checks: [] } });
  await keepApprove(p2.id);
  const d = await db.draft.findFirstOrThrow({ where: { projectId: p2.id, status: "approved" } });
  assert.equal(d.title, "시리즈 제목");
});

test("two taps make one next part", async () => {
  const a = await newAccount();
  const p1 = await part(a.id, { title: "제목" });
  const [x, y] = await Promise.all([startNextPart(a.id, p1.id), startNextPart(a.id, p1.id)]);
  assert.ok("link" in x && "link" in y);
  assert.equal(await db.project.count({ where: { accountId: a.id, keepSeriesId: p1.id } }), 1);
  assert.equal(await db.project.count({ where: { accountId: a.id } }), 2);
  // both links open the same part: each token's participant belongs to that one project
  const tokens = [x.link, y.link].map((l) => l.replace("/p/", ""));
  const { hashToken } = await import("../tokens");
  const links = await db.accessLink.findMany({ where: { tokenHash: { in: tokens.map(hashToken) } }, include: { participant: true } });
  assert.equal(new Set(links.map((l) => l.participant.projectId)).size, 1);
});

test("a removed unkept part does not block the title", async () => {
  const a = await newAccount();
  const p1 = await part(a.id, { title: "제목" });
  const p2 = await part(a.id, { status: "telling", root: p1.id, part: 2 });
  await db.project.update({ where: { id: p2.id }, data: { hiddenAt: new Date() } });
  assert.equal(await nextPartNo(a.id, p1.id), 3);
  const r = await startNextPart(a.id, p1.id);
  assert.ok("link" in r);
  const p3 = await db.project.findFirstOrThrow({ where: { accountId: a.id, keepPart: 3 } });
  assert.equal(p3.keepSeriesId, p1.id);
  await db.project.update({ where: { id: p3.id }, data: { status: KEPT, keptAt: new Date() } });
  assert.deepEqual(await startNextPart(a.id, p1.id), { error: "한 제목에 3편까지 말씀하실 수 있어요." });
});

test("startNextPart refuses while another story is being told", async () => {
  const a = await newAccount();
  const p1 = await part(a.id, { title: "부산 피난길" });
  const record = async (id: string) => {
    const who = await db.participant.findFirst({ where: { projectId: id } }) ?? (await db.participant.create({ data: { projectId: id, role: "subject", name: "x" } }));
    await db.telling.create({ data: { projectId: id, participantId: who.id, kind: "voice", part: "story", audioPath: `keep_${id}/a.m4a`, durationSec: 30 } });
  };
  const other = await part(a.id, { status: "telling" }); // a new story, untitled, being told
  await record(other.id);
  assert.deepEqual(await startNextPart(a.id, p1.id), { error: BUSY });
  assert.equal(await db.project.count({ where: { accountId: a.id, keepSeriesId: p1.id } }), 0);
  // once that story is kept, part 2 starts; asked again while part 2 is told: part 2's own link, no second part
  await db.project.update({ where: { id: other.id }, data: { status: KEPT, keptAt: new Date() } });
  const r = await startNextPart(a.id, p1.id);
  assert.ok("link" in r);
  const again = await startNextPart(a.id, p1.id);
  assert.ok("link" in again);
  assert.equal(await db.project.count({ where: { accountId: a.id, keepSeriesId: p1.id } }), 1);
  // and part 2 being told blocks another title's next part
  await record((await db.project.findFirstOrThrow({ where: { accountId: a.id, keepSeriesId: p1.id } })).id);
  assert.deepEqual(await startNextPart(a.id, other.id), { error: BUSY });
});

test("startNextPart: a story begun with nothing recorded does not stand in the way", async () => {
  const a = await newAccount();
  const p1 = await part(a.id, { title: "부산 피난길" });
  await startKeep(a.id);
  assert.ok("link" in (await startNextPart(a.id, p1.id)));
});

test("seriesTitle keeps the title after part 1 is erased", async () => {
  const { eraseStory } = await import("../erase");
  const a = await newAccount();
  const p1 = await part(a.id, { title: "부산 피난길" });
  await part(a.id, { root: p1.id, part: 2, title: "부산 피난길" });
  assert.equal(await seriesTitle(p1.id), "부산 피난길");
  await eraseStory(a.id, p1.id, "keep");
  assert.equal(await db.draft.count({ where: { projectId: p1.id } }), 0);
  assert.equal(await seriesTitle(p1.id), "부산 피난길");
  const lone = await part(a.id, {});
  assert.equal(await seriesTitle(lone.id), "나의 이야기");
});

test("startNextPart from part 2 still works after part 1 is erased", async () => {
  const { eraseStory } = await import("../erase");
  const a = await newAccount();
  const p1 = await part(a.id, { title: "부산 피난길" });
  const p2 = await part(a.id, { root: p1.id, part: 2, title: "부산 피난길" });
  await eraseStory(a.id, p1.id, "keep");
  const r = await startNextPart(a.id, p2.id);
  assert.ok("link" in r && r.link.startsWith("/p/"));
  const p3 = await db.project.findFirstOrThrow({ where: { accountId: a.id, keepPart: 3 } });
  assert.equal(p3.keepSeriesId, p1.id);
  assert.equal(p3.topic, "부산 피난길");
});

test("keep erase: second tap is a quiet no-op, another account is refused", async () => {
  // the exact call hideKeep makes: eraseStory(owner, id, "keep")
  const { eraseStory } = await import("../erase");
  const a = await newAccount();
  const b = await newAccount();
  const p = await part(a.id, { title: "두 번 누름" });
  await assert.rejects(() => eraseStory(b.id, p.id, "keep"), { message: "이 이야기를 지울 수 없어요." });
  await eraseStory(a.id, p.id, "keep");
  assert.deepEqual(await eraseStory(a.id, p.id, "keep"), { erased: [] });
});

test("a new title reaches the parts that are there, never an erased one", async () => {
  const { eraseStory } = await import("../erase");
  const { renameTitle } = await import("./series");
  const a = await newAccount();
  const p1 = await part(a.id, { title: "옛 제목" });
  const p2 = await part(a.id, { root: p1.id, part: 2, title: "옛 제목" });
  await eraseStory(a.id, p1.id, "keep");
  assert.deepEqual(await renameTitle(p2, " 새   제목 "), [p2.id]);
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: p2.id } })).topic, "새 제목");
  assert.equal((await db.draft.findFirstOrThrow({ where: { projectId: p2.id } })).title, "새 제목");
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: p1.id } })).topic, null);
  assert.equal(await renameTitle(p2, "  "), null);
  assert.equal(await renameTitle(p2, "새 제목"), null);
});
