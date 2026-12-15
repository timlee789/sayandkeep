import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as scripts/clips-e2e.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("story.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { db } from "../db";
import { openDraft, NEEDS_YOU } from "../customer";
import { startKeep, keepInProgress, keepUsage, registerKeepVoice, makeKeepPdf, keepPdfInput, keepApprove, keepBeginHearing } from "./story";
import { keepKey, keepPut, keepLoad } from "./store";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { KEPT, keepMonthlyLimit } from "./rules";

// Recordings of these tests go to a throw-away folder (keep storage reads the env lazily); no R2 keys here.
const dir = mkdtempSync(path.join(os.tmpdir(), "keep-story-test-"));
process.env.UPLOAD_DIR = dir;
delete process.env.R2_KEEP_ACCESS_KEY_ID;
delete process.env.R2_KEEP_SECRET_ACCESS_KEY;
delete process.env.VERCEL;
test.after(() => rm(dir, { recursive: true, force: true }));

const uniq = () => `T${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

async function newAccount() {
  const phone = `+1555019${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(Date.now() % 1000).padStart(3, "0")}`;
  return db.account.create({ data: { phone, name: "keep test" } });
}

test("startKeep makes a keep story that is paid-marked and never a draft", async () => {
  const a = await newAccount();
  const r = await startKeep(a.id);
  assert.ok("link" in r && r.link.startsWith("/p/"));
  const p = await db.project.findFirstOrThrow({ where: { accountId: a.id } });
  assert.equal(p.service, "keep");
  assert.equal(p.status, "telling");
  assert.notEqual(p.paidAt, null);
  assert.equal(p.steps7, true);
  assert.equal(await openDraft(a.id), null);
  const drafts = await db.project.count({ where: { accountId: a.id, paidAt: null, steps7: true } });
  assert.equal(drafts, 0);
  assert.equal(await db.event.count({ where: { projectId: p.id, type: "keep_started" } }), 1);
});

test("a second startKeep continues the same story", async () => {
  const a = await newAccount();
  await startKeep(a.id);
  const first = await keepInProgress(a.id);
  assert.ok(first);
  const r = await startKeep(a.id);
  assert.ok("link" in r);
  assert.equal((await keepInProgress(a.id))?.id, first.id);
  assert.equal(await db.project.count({ where: { accountId: a.id } }), 1);
});

test("monthly limit counts hidden and finished stories; last month does not count", async () => {
  const a = await newAccount();
  const now = new Date();
  const limit = keepMonthlyLimit();
  for (let i = 0; i < limit; i++) {
    await db.project.create({
      data: { code: uniq(), flow: "v9", accountId: a.id, service: "keep", status: KEPT, steps7: true, paidAt: now, hiddenAt: i === 0 ? now : null, keptAt: now },
    });
  }
  assert.deepEqual(await keepUsage(a.id, now), { used: limit, limit });
  assert.deepEqual(await startKeep(a.id, now), { full: true });
  const one = await db.project.findFirstOrThrow({ where: { accountId: a.id } });
  await db.project.update({ where: { id: one.id }, data: { createdAt: new Date(now.getTime() - 40 * 24 * 3600 * 1000) } });
  const r = await startKeep(a.id, now);
  assert.ok("link" in r);
});

test("keepInProgress ignores kept, hidden and canceled stories", async () => {
  const a = await newAccount();
  assert.equal(await keepInProgress(a.id), null);
  const base = { flow: "v9", accountId: a.id, service: "keep", steps7: true, paidAt: new Date() };
  await db.project.create({ data: { ...base, code: uniq(), status: KEPT } });
  await db.project.create({ data: { ...base, code: uniq(), status: "telling", hiddenAt: new Date() } });
  await db.project.create({ data: { ...base, code: uniq(), status: "telling", canceledAt: new Date() } });
  assert.equal(await keepInProgress(a.id), null);
  const open = await db.project.create({ data: { ...base, code: uniq(), status: "telling" } });
  assert.equal((await keepInProgress(a.id))?.id, open.id);
});

async function keepStory() {
  const a = await newAccount();
  await startKeep(a.id);
  const project = await db.project.findFirstOrThrow({ where: { accountId: a.id }, include: { participants: true } });
  return { project, participant: project.participants[0] };
}
const stored = async (projectId: string, bytes = 100) => {
  const key = keepKey(projectId, "audio/mp4");
  await keepPut(key, new Uint8Array(bytes).fill(1), "audio/mp4");
  return key;
};

test("registerKeepVoice: a key of another story is refused (400)", async () => {
  const one = await keepStory();
  const other = await keepStory();
  const key = await stored(other.project.id);
  assert.deepEqual(await registerKeepVoice(one.project.id, one.participant.id, key, "audio/mp4", 30), { error: "이 녹음은 이 이야기의 것이 아니에요.", status: 400 });
  assert.equal(await db.telling.count({ where: { projectId: one.project.id } }), 0);
});

test("registerKeepVoice: a video story is refused (409)", async () => {
  const a = await newAccount();
  const p = await db.project.create({
    data: { code: uniq(), flow: "v9", accountId: a.id, service: "story", status: "telling", participants: { create: { role: "subject", name: "x" } } },
    include: { participants: true },
  });
  const key = await stored(p.id);
  const r = await registerKeepVoice(p.id, p.participants[0].id, key, "audio/mp4", 30);
  assert.ok("error" in r && r.status === 409);
  assert.equal(await db.telling.count({ where: { projectId: p.id } }), 0);
});

test("registerKeepVoice: 1790 s so far and 30 s more is too long (413); a dropped part does not count", async () => {
  const { project, participant } = await keepStory();
  const mk = (durationSec: number, excluded = false) =>
    db.telling.create({ data: { projectId: project.id, participantId: participant.id, kind: "voice", part: "story", durationSec, excluded } });
  await mk(900);
  await mk(890);
  await mk(900, true);
  const key = await stored(project.id);
  assert.deepEqual(await registerKeepVoice(project.id, participant.id, key, "audio/mp4", 30), { error: "이 이야기는 녹음을 30분까지 받아요.", status: 413 });
  assert.equal(await db.telling.count({ where: { projectId: project.id } }), 3);
  const ok = await registerKeepVoice(project.id, participant.id, key, "audio/mp4", 20);
  assert.ok("tellingId" in ok);
});

test("registerKeepVoice: nothing stored at the key, or an empty file, is refused (400)", async () => {
  const { project, participant } = await keepStory();
  const missing = keepKey(project.id, "audio/mp4");
  const r1 = await registerKeepVoice(project.id, participant.id, missing, "audio/mp4", 10);
  assert.ok("error" in r1 && r1.status === 400);
  const empty = keepKey(project.id, "audio/mp4");
  await keepPut(empty, new Uint8Array(0), "audio/mp4");
  const r2 = await registerKeepVoice(project.id, participant.id, empty, "audio/mp4", 10);
  assert.ok("error" in r2 && r2.status === 400);
  assert.equal(await db.telling.count({ where: { projectId: project.id } }), 0);
});

test("registerKeepVoice: a story that is not being told any more is refused (409)", async () => {
  const { project, participant } = await keepStory();
  await db.project.update({ where: { id: project.id }, data: { status: "hearing" } });
  const r = await registerKeepVoice(project.id, participant.id, await stored(project.id), "audio/mp4", 10);
  assert.ok("error" in r && r.status === 409);
});

test("registerKeepVoice: a good recording makes one voice Telling holding the key", async () => {
  const { project, participant } = await keepStory();
  const key = await stored(project.id);
  const r = await registerKeepVoice(project.id, participant.id, key, "audio/mp4;codecs=mp4a", 42.4);
  assert.ok("tellingId" in r);
  const t = await db.telling.findUniqueOrThrow({ where: { id: (r as { tellingId: string }).tellingId } });
  assert.equal(t.audioPath, key);
  assert.equal(t.kind, "voice");
  assert.equal(t.part, "story");
  assert.equal(t.durationSec, 42);
  assert.equal(t.audioMime, "audio/mp4");
  assert.equal(t.excluded, false);
  assert.equal(await db.event.count({ where: { projectId: project.id, type: "telling" } }), 1);
});

test("makeKeepPdf: the latest approved text becomes keep_<id>/story-v<n>.pdf and keepPdfKey follows it; older PDFs stay", async () => {
  const { project, participant } = await keepStory();
  await db.participant.update({ where: { id: participant.id }, data: { name: "김영희" } });
  await db.telling.create({ data: { projectId: project.id, participantId: participant.id, kind: "voice", part: "story", durationSec: 500 } });
  await db.telling.create({ data: { projectId: project.id, participantId: participant.id, kind: "voice", part: "story", durationSec: 900, excluded: true } });
  const mk = (version: number, status: string, title: string) =>
    db.draft.create({
      data: { projectId: project.id, version, status, kind: "own", title, createdBy: "ai", checks: [], paragraphs: { create: [{ order: 1, text: `${title} 첫 문단입니다.`, sources: [], showingIds: [] }, { order: 2, text: "둘째 문단입니다.", sources: [], showingIds: [] }] } },
    });
  await mk(1, "approved", "첫 제목");
  await mk(2, "customer_review", "아직 아님");
  const k1 = await makeKeepPdf(project.id);
  assert.equal(k1, `keep_${project.id}/story-v1.pdf`);
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: project.id } })).keepPdfKey, k1);
  assert.equal((await keepLoad(k1)).subarray(0, 4).toString(), "%PDF");
  await mk(3, "approved", "고친 제목");
  const k3 = await makeKeepPdf(project.id);
  assert.equal(k3, `keep_${project.id}/story-v3.pdf`);
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: project.id } })).keepPdfKey, k3);
  assert.equal((await keepLoad(k1)).subarray(0, 4).toString(), "%PDF");
});

test("makeKeepPdf: no approved text is an error", async () => {
  const { project } = await keepStory();
  await assert.rejects(makeKeepPdf(project.id));
});

test("keepPdfInput: the date is Project.keptAt, not the time of making; makeKeepPdf still works with keptAt set", async () => {
  const kept = new Date("2026-11-03T15:00:00Z");
  const draft = { title: "제목", paragraphs: [{ text: "가" }] };
  assert.equal(keepPdfInput({ keptAt: kept }, draft, "김", 60).keptAt, kept);
  assert.ok(Math.abs(keepPdfInput({ keptAt: null }, draft, "김", 60).keptAt.getTime() - Date.now()) < 5000);
  const { project } = await keepStory();
  await db.project.update({ where: { id: project.id }, data: { keptAt: kept } });
  await db.draft.create({ data: { projectId: project.id, version: 1, status: "approved", kind: "own", title: "t", createdBy: "ai", checks: [], paragraphs: { create: [{ order: 1, text: "가나다", sources: [], showingIds: [] }] } } });
  const key = await makeKeepPdf(project.id);
  assert.equal((await keepLoad(key)).subarray(0, 4).toString(), "%PDF");
});

const review = (projectId: string, version: number, status: string, title = "제목") =>
  db.draft.create({ data: { projectId, version, status, kind: "own", title, createdBy: "ai", checks: [], paragraphs: { create: [{ order: 1, text: `${title} 문단입니다.`, sources: [], showingIds: [] }] } } });

test("keepApprove: the latest review text is approved, others superseded, story is kept with a date, event logged; not a draft, not waiting for the customer", async () => {
  const { project } = await keepStory();
  await db.project.update({ where: { id: project.id }, data: { status: "own_review" } });
  await review(project.id, 1, "superseded");
  await review(project.id, 2, "customer_review");
  await review(project.id, 3, "customer_review");
  const before = Date.now();
  await keepApprove(project.id);
  const p = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  assert.equal(p.status, KEPT);
  assert.ok(p.keptAt && p.keptAt.getTime() >= before - 1000);
  const drafts = await db.draft.findMany({ where: { projectId: project.id }, orderBy: { version: "asc" } });
  assert.deepEqual(drafts.map((d) => d.status), ["superseded", "superseded", "approved"]);
  assert.ok(drafts[2].approvedAt);
  assert.equal(await db.event.count({ where: { projectId: project.id, type: "kept" } }), 1);
  // not the story "still being written", and not one that waits for the customer (customer.ts homeFor)
  assert.equal(await openDraft(p.accountId!), null);
  assert.equal(NEEDS_YOU.includes(p.status), false);
  assert.equal(await keepInProgress(p.accountId!), null);
});

test("keepApprove: already kept does nothing; no review text throws and changes nothing", async () => {
  const { project } = await keepStory();
  await db.project.update({ where: { id: project.id }, data: { status: "own_review" } });
  await assert.rejects(keepApprove(project.id));
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: project.id } })).status, "own_review");
  await review(project.id, 1, "customer_review");
  await keepApprove(project.id);
  const first = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  await review(project.id, 2, "customer_review");
  await keepApprove(project.id);
  const again = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  assert.equal(again.keptAt?.getTime(), first.keptAt?.getTime());
  assert.equal(await db.event.count({ where: { projectId: project.id, type: "kept" } }), 1);
  assert.equal((await db.draft.findMany({ where: { projectId: project.id, status: "approved" } })).length, 1);
  assert.equal((await db.draft.findFirstOrThrow({ where: { projectId: project.id, version: 2 } })).status, "customer_review");
});

test("keepBeginHearing: telling becomes hearing once; a second call starts nothing", async () => {
  const { project } = await keepStory();
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: project.id } })).status, "telling");
  assert.equal(await keepBeginHearing(project.id), true);
  const p = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  assert.equal(p.status, "hearing");
  assert.equal(p.stage, 5);
  assert.equal(await keepBeginHearing(project.id), false); // double tap: no second job
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: project.id } })).status, "hearing");
});

test("keepBeginHearing: a video story is never touched", async () => {
  const { project } = await keepStory();
  await db.project.update({ where: { id: project.id }, data: { service: "tv" } });
  assert.equal(await keepBeginHearing(project.id), false);
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: project.id } })).status, "telling");
});
