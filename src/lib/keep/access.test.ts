import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as scripts/clips-e2e.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("access.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { db } from "../db";
import { KEPT, notKeep } from "./rules";
import { familyLinkFor, renewFamilyLink } from "./family";
import { canSee, keepEditText, keepList, keepTitles, pdfIsStale, playableVoiceKey } from "./access";

async function newAccount() {
  const phone = `+1555019${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(Date.now() % 1000).padStart(3, "0")}`;
  return db.account.create({ data: { phone, name: "access test" } });
}

/**
 * Projects are made straight in the table with their own code: createStory numbers stories by counting rows, so
 * test files running side by side would collide on Project.code.
 */
let seq = 0;
async function project(accountId: string, service: string | null) {
  const code = `AC${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}${seq++}`;
  return db.project.create({
    data: {
      code, flow: "v9", accountId, service, steps7: true, status: "telling", paidAt: new Date(),
      participants: { create: { role: "subject", name: "고객", contact: "x" } },
    },
  });
}

/** A keep story with one approved text; kept (default) or still being told. */
async function story(accountId: string, o: { kept?: boolean; title?: string; text?: string; voices?: number; keptAt?: Date } = {}) {
  const p = await project(accountId, "keep");
  const sub = await db.participant.findFirstOrThrow({ where: { projectId: p.id, role: "subject" } });
  for (let i = 0; i < (o.voices ?? 0); i++) {
    await db.telling.create({ data: { projectId: p.id, participantId: sub.id, kind: "voice", part: "story", audioPath: `keep_${p.id}/${i}-x.webm`, audioMime: "audio/webm", durationSec: 60 } });
  }
  if (o.text !== undefined || o.kept !== false) {
    await db.draft.create({
      data: {
        projectId: p.id, version: 1, status: "approved", kind: "own", title: o.title ?? "제목", createdBy: "ai", checks: [],
        paragraphs: { create: (o.text ?? "첫 문단입니다.").split("\n\n").map((text, order) => ({ order, text, sources: [], showingIds: [] })) },
      },
    });
  }
  if (o.kept !== false) await db.project.update({ where: { id: p.id }, data: { status: KEPT, keptAt: o.keptAt ?? new Date() } });
  return p.id;
}

test("keepList leaves out hidden stories; the owner sees the unfinished one too", async () => {
  const a = await newAccount();
  const kept = await story(a.id, { title: "하나", voices: 2 });
  const hidden = await story(a.id, { title: "숨김" });
  await db.project.update({ where: { id: hidden }, data: { hiddenAt: new Date() } });
  const open = await story(a.id, { kept: false });
  const list = await keepList(a.id, { forFamily: false });
  assert.deepEqual(list.map((x) => x.id).sort(), [kept, open].sort());
  const one = list.find((x) => x.id === kept)!;
  assert.equal(one.title, "하나");
  assert.equal(one.tellings.length, 2);
  assert.equal(one.seconds, 120);
  assert.deepEqual(one.paragraphs, ["첫 문단입니다."]);
});

test("keepList for the family: only kept stories not hidden from the family", async () => {
  const a = await newAccount();
  const shown = await story(a.id);
  const famHidden = await story(a.id);
  await db.project.update({ where: { id: famHidden }, data: { familyHidden: true } });
  const hidden = await story(a.id);
  await db.project.update({ where: { id: hidden }, data: { hiddenAt: new Date() } });
  await story(a.id, { kept: false });
  const list = await keepList(a.id, { forFamily: true });
  assert.deepEqual(list.map((x) => x.id), [shown]);
});

test("keepList is newest first and only this account's", async () => {
  const a = await newAccount();
  const b = await newAccount();
  const old = await story(a.id, { keptAt: new Date("2026-01-05T12:00:00Z") });
  const recent = await story(a.id, { keptAt: new Date("2026-02-05T12:00:00Z") });
  await story(b.id);
  assert.deepEqual((await keepList(a.id, { forFamily: false })).map((x) => x.id), [recent, old]);
});

test("keepTitles groups parts in order", async () => {
  const a = await newAccount();
  const other = await story(a.id, { title: "다른 이야기", keptAt: new Date("2026-01-01T12:00:00Z") });
  // part 1's id is known before its row: parts 2, 1, 3 are made out of order
  const p2 = await story(a.id, { title: "우리 집", keptAt: new Date("2026-03-01T12:00:00Z") });
  const p1 = await story(a.id, { title: "우리 집", keptAt: new Date("2026-02-01T12:00:00Z") });
  const p3 = await story(a.id, { title: "우리 집", keptAt: new Date("2026-01-15T12:00:00Z") });
  await db.project.update({ where: { id: p2 }, data: { keepSeriesId: p1, keepPart: 2 } });
  await db.project.update({ where: { id: p3 }, data: { keepSeriesId: p1, keepPart: 3 } });
  const titles = await keepTitles(a.id, { forFamily: false });
  assert.deepEqual(titles.map((t) => t.rootId), [p1, other]);
  assert.equal(titles[0].title, "우리 집");
  assert.deepEqual(titles[0].parts.map((x) => [x.part, x.id, x.rootId]), [[1, p1, p1], [2, p2, p1], [3, p3, p1]]);
  assert.deepEqual(titles[1].parts.map((x) => [x.part, x.rootId]), [[1, other]]);
  // the one being told comes first
  const open = await story(a.id, { kept: false });
  assert.equal((await keepTitles(a.id, { forFamily: false }))[0].rootId, open);
  // the family: a part hidden from the family is left out, the others stay
  await db.project.update({ where: { id: p2 }, data: { familyHidden: true } });
  const fam = await keepTitles(a.id, { forFamily: true });
  assert.deepEqual(fam.map((t) => t.rootId), [p1, other]);
  assert.deepEqual(fam[0].parts.map((x) => x.part), [1, 3]);
});

test("canSee: the owner only; a hidden or non-keep story is not seen", async () => {
  const a = await newAccount();
  const b = await newAccount();
  const id = await story(a.id);
  assert.equal(await canSee({ accountId: a.id }, id), true);
  assert.equal(await canSee({ accountId: b.id }, id), false);
  assert.equal(await canSee({ accountId: a.id }, "no-such-id"), false);
  await db.project.update({ where: { id }, data: { hiddenAt: new Date() } });
  assert.equal(await canSee({ accountId: a.id }, id), false);
  const video = await project(a.id, null);
  assert.equal(await canSee({ accountId: a.id }, video.id), false);
});

test("canSee by family code: only the kept, family-visible, not-removed stories of that link's account", async () => {
  const a = await newAccount();
  const b = await newAccount();
  const code = await familyLinkFor(a.id);
  const f = { familyCode: code };
  const shown = await story(a.id);
  assert.equal(await canSee(f, shown), true);
  const famHidden = await story(a.id);
  await db.project.update({ where: { id: famHidden }, data: { familyHidden: true } });
  assert.equal(await canSee(f, famHidden), false);
  const removed = await story(a.id);
  await db.project.update({ where: { id: removed }, data: { hiddenAt: new Date() } });
  assert.equal(await canSee(f, removed), false);
  assert.equal(await canSee(f, await story(a.id, { kept: false })), false);
  assert.equal(await canSee(f, (await project(a.id, null)).id), false);
  assert.equal(await canSee(f, await story(b.id)), false); // another account's story
  assert.equal(await canSee(f, "no-such-id"), false);
  assert.equal(await canSee({ familyCode: "no-such-code-no-such-code-x" }, shown), false);
  // a renewed link: the old code sees nothing, the new one sees the story
  const fresh = await renewFamilyLink(a.id);
  assert.equal(await canSee(f, shown), false);
  assert.equal(await canSee({ familyCode: fresh }, shown), true);
});

test("NULL trap: notKeep finds an old story whose service is NULL, and not the keep story", async () => {
  const a = await newAccount();
  const old = await project(a.id, null); // service is NULL, like every story before keep
  assert.equal(old.service, null);
  const keepId = await story(a.id);
  const found = (await db.project.findMany({ where: { accountId: a.id, ...notKeep }, select: { id: true } })).map((x) => x.id);
  assert.deepEqual(found, [old.id]);
  assert.ok(!found.includes(keepId));
  // the trap itself: a bare `not: "keep"` loses the NULL row
  const bare = await db.project.findMany({ where: { accountId: a.id, service: { not: "keep" } }, select: { id: true } });
  assert.equal(bare.length, 0);
});

test("keepEditText: a changed text is a new approved version, the old one superseded", async () => {
  const a = await newAccount();
  const id = await story(a.id, { text: "처음 글입니다." });
  assert.equal(await keepEditText(id, "고친 글입니다.\n\n둘째 문단입니다. 셋째 문장."), true);
  const drafts = await db.draft.findMany({ where: { projectId: id }, orderBy: { version: "asc" }, include: { paragraphs: { orderBy: { order: "asc" } } } });
  assert.deepEqual(drafts.map((d) => [d.version, d.status]), [[1, "superseded"], [2, "approved"]]);
  assert.equal(drafts[1].kind, "own");
  assert.equal(drafts[1].title, "제목");
  assert.deepEqual(drafts[1].paragraphs.map((p) => p.text), ["고친 글입니다.", "둘째 문단입니다. 셋째 문장."]);
  assert.ok(drafts[1].approvedAt);
});

test("keepEditText: same text, empty text, an unfinished story and keptAt", async () => {
  const a = await newAccount();
  const at = new Date("2026-03-03T12:00:00Z");
  const id = await story(a.id, { text: "처음 글입니다.", keptAt: at });
  assert.equal(await keepEditText(id, "  처음   글입니다.\n"), false);
  assert.equal(await keepEditText(id, "   \n "), false);
  assert.equal(await db.draft.count({ where: { projectId: id } }), 1);
  await keepEditText(id, "바뀐 글.");
  assert.deepEqual((await db.project.findUniqueOrThrow({ where: { id } })).keptAt, at);
  const open = await story(a.id, { kept: false, text: "쓰는 중" });
  assert.equal(await keepEditText(open, "바뀐 글."), false);
  assert.equal(await db.draft.count({ where: { projectId: open } }), 1);
});

test("playableVoiceKey: only a voice, story part, not left out, keep story, keep key", () => {
  const ok = { kind: "voice", part: "story", excluded: false, audioPath: "keep_p1/1-a.webm", project: { service: "keep" } };
  assert.equal(playableVoiceKey(ok), "keep_p1/1-a.webm");
  assert.equal(playableVoiceKey(null), null);
  assert.equal(playableVoiceKey({ ...ok, excluded: true }), null);
  assert.equal(playableVoiceKey({ ...ok, kind: "text" }), null);
  assert.equal(playableVoiceKey({ ...ok, part: "fix" }), null);
  assert.equal(playableVoiceKey({ ...ok, project: { service: null } }), null);
  assert.equal(playableVoiceKey({ ...ok, project: { service: "clips" } }), null);
  assert.equal(playableVoiceKey({ ...ok, audioPath: "r2_x/1.webm" }), null);
  assert.equal(playableVoiceKey({ ...ok, audioPath: null }), null);
});

test("pdfIsStale: no key, or a key of another version, is stale", () => {
  assert.equal(pdfIsStale(null, 1), true);
  assert.equal(pdfIsStale("keep_p/story-v1.pdf", 1), false);
  assert.equal(pdfIsStale("keep_p/story-v1.pdf", 2), true);
  assert.equal(pdfIsStale("keep_p/story-v12.pdf", 2), true);
  assert.equal(pdfIsStale("keep_p/other.pdf", 2), true);
  assert.equal(pdfIsStale("keep_p/story-v1.pdf", null), false);
});
