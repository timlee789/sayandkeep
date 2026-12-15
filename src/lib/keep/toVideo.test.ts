import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as scripts/clips-e2e.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("toVideo.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { mkdtempSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { db } from "../db";
import { loadFile } from "../storage";
import { ownVoicePossible } from "../reader";
import { keepEditText } from "./access";
import { KEEP_TEXT_MAX_SEC, KEPT } from "./rules";
import { approveText } from "../story";
import { createStory, scriptSecOf } from "../customer";
import { asKind, scriptPrice } from "../price";
import { keepKey, keepPut } from "./store";
import { startKeep, keepUsage } from "./story";
import { keepToVideo, keepVideoState, ownVoiceAllowed } from "./toVideo";

// Recordings (keep and video copies) go to a throw-away folder; no R2 or Blob keys here.
const dir = mkdtempSync(path.join(os.tmpdir(), "keep-tovideo-test-"));
process.env.UPLOAD_DIR = dir;
delete process.env.R2_KEEP_ACCESS_KEY_ID;
delete process.env.R2_KEEP_SECRET_ACCESS_KEY;
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;
delete process.env.STRIPE_SECRET_KEY; // an erase closes open Stripe pages: never the real ones here
test.after(() => rm(dir, { recursive: true, force: true }));

async function newAccount() {
  const phone = `+1555018${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(Date.now() % 1000).padStart(3, "0")}`;
  return db.account.create({ data: { phone, name: "video test" } });
}

const WORDS = [{ w: "옛날", s: 0.1, e: 0.5, p: 0.9 }];

/** A kept part: two voice recordings in keep storage, one approved own Draft whose paragraphs point at both. */
async function keptPart(o: { secs?: [number, number]; extras?: boolean; text?: string } = {}) {
  const a = await newAccount();
  await startKeep(a.id);
  const p = await db.project.findFirstOrThrow({ where: { accountId: a.id }, include: { participants: true } });
  const sub = p.participants[0];
  await db.participant.update({ where: { id: sub.id }, data: { name: "김순자" } });
  const [s1, s2] = o.secs ?? [120, 90];
  const tellings = [];
  for (const [i, secs] of [s1, s2].entries()) {
    const key = keepKey(p.id, "audio/mp4");
    await keepPut(key, new Uint8Array(50 + i).fill(7 + i), "audio/mp4");
    tellings.push(
      await db.telling.create({
        data: { projectId: p.id, participantId: sub.id, kind: "voice", part: "story", audioPath: key, audioMime: "audio/mp4", durationSec: secs, text: `말씀 ${i}`, words: WORDS, transcribed: true, sttProvider: "test" },
      }),
    );
  }
  // the topic recording and a recording left out stay behind (design 8-1)
  const extras = [];
  if (o.extras) {
    for (const [part, excluded] of [["topic", false], ["story", true]] as const) {
      const key = keepKey(p.id, "audio/mp4");
      await keepPut(key, new Uint8Array(10).fill(3), "audio/mp4");
      extras.push(await db.telling.create({ data: { projectId: p.id, participantId: sub.id, kind: "voice", part, excluded, audioPath: key, audioMime: "audio/mp4", durationSec: 20, text: part } }));
    }
  }
  await db.draft.create({
    data: {
      projectId: p.id, version: 1, status: "approved", kind: "own", title: "어린 시절", createdBy: "ai", checks: [], approvedAt: new Date(),
      paragraphs: {
        create: [
          { order: 0, text: o.text ?? "어릴 때 우리 집은 바닷가에 있었어요.", sources: [tellings[0].id, "gone", ...extras.map((x) => x.id)], showingIds: [] },
          { order: 1, text: "아버지는 배를 타셨어요.", sources: [tellings[1].id], showingIds: [] },
        ],
      },
    },
  });
  await db.project.update({ where: { id: p.id }, data: { status: KEPT, keptAt: new Date(), topic: "어린 시절" } });
  return { account: a, kept: p.id, tellings };
}

const linkOf = (r: Awaited<ReturnType<typeof keepToVideo>>) => {
  assert.ok("link" in r, JSON.stringify(r));
  return r.link;
};
const copyOf = (kept: string) => db.project.findFirstOrThrow({ where: { keepFromId: kept }, orderBy: { createdAt: "desc" } });

test("toVideo copies text and voice", async () => {
  const { account, kept, tellings } = await keptPart({ extras: true });
  const link = linkOf(await keepToVideo(account.id, kept, "talk", null));
  assert.ok(link.startsWith("/p/"));
  const v = await copyOf(kept);
  assert.equal(v.service, "talk");
  assert.equal(v.videoKind, "talking");
  assert.equal(v.steps7, true);
  assert.equal(v.status, "look_confirm");
  assert.equal(v.paidAt, null);
  assert.equal(v.keepFromId, kept);
  assert.equal(v.textMode, "own");
  assert.equal(v.stage, 6);
  assert.equal(v.look, "anime");
  assert.equal(v.tellerGender, null);
  assert.equal(v.keptAt, null);
  assert.equal(v.keepPdfKey, null);
  assert.equal(v.topic, "어린 시절");
  assert.equal(v.narrationVoice, "self_original"); // untouched voice text: 처음 녹음 그대로 is the default
  const copies = await db.telling.findMany({ where: { projectId: v.id }, orderBy: { createdAt: "asc" } });
  assert.equal(copies.length, 2);
  for (const [i, c] of copies.entries()) {
    const o = tellings[i];
    assert.notEqual(c.id, o.id);
    assert.equal(c.text, o.text);
    assert.deepEqual(c.words, o.words);
    assert.equal(c.durationSec, o.durationSec);
    assert.equal(c.transcribed, true);
    assert.ok(c.audioPath && !c.audioPath.startsWith("keep_"));
    assert.deepEqual(await loadFile(c.audioPath!), await loadFile(o.audioPath!));
  }
  const sub = await db.participant.findFirstOrThrow({ where: { projectId: v.id, role: "subject" } });
  assert.ok(copies.every((c) => c.participantId === sub.id));
  assert.equal(sub.name, "video test"); // the account's name (createStory) stays when it is a real name
  const drafts = await db.draft.findMany({ where: { projectId: v.id }, include: { paragraphs: { orderBy: { order: "asc" } } } });
  assert.equal(drafts.length, 1);
  const d = drafts[0];
  assert.equal(d.status, "approved");
  assert.equal(d.version, 1);
  assert.equal(d.title, "어린 시절");
  assert.equal(d.createdBy, "ai");
  assert.ok(d.approvedAt);
  assert.deepEqual(d.paragraphs.map((x) => x.text), ["어릴 때 우리 집은 바닷가에 있었어요.", "아버지는 배를 타셨어요."]);
  assert.deepEqual(d.paragraphs.map((x) => x.sources), [[copies[0].id], [copies[1].id]]);
  assert.equal(await db.event.count({ where: { projectId: v.id, type: "video_from_keep" } }), 1);
  assert.equal(await db.event.count({ where: { projectId: kept, type: "keep_to_video" } }), 1);
});

test("toVideo leaves the kept part alone", async () => {
  const { account, kept } = await keptPart();
  const snap = async () => {
    const p = await db.project.findUniqueOrThrow({
      where: { id: kept },
      include: { tellings: { orderBy: { createdAt: "asc" } }, drafts: { include: { paragraphs: { orderBy: { order: "asc" } } } } },
    });
    return { status: p.status, keptAt: p.keptAt, paidAt: p.paidAt, tellings: p.tellings, drafts: p.drafts.map((d) => ({ ...d, updatedAt: null })) };
  };
  const before = await snap();
  linkOf(await keepToVideo(account.id, kept, "story", "m"));
  assert.deepEqual(await snap(), before);
});

test("toVideo makes one copy for two taps", async () => {
  const { account, kept } = await keptPart();
  const [r1, r2] = await Promise.all([keepToVideo(account.id, kept, "talk", null), keepToVideo(account.id, kept, "talk", null)]);
  linkOf(r1);
  linkOf(r2);
  assert.equal(await db.project.count({ where: { keepFromId: kept } }), 1);
  const r3 = await keepToVideo(account.id, kept, "talk", null);
  linkOf(r3);
  assert.equal(await db.project.count({ where: { keepFromId: kept } }), 1);
  const v = await copyOf(kept);
  // every link opens the same copy
  for (const r of [r1, r2, r3]) {
    const token = linkOf(r).slice(3);
    const { hashToken } = await import("../tokens");
    const l = await db.accessLink.findFirstOrThrow({ where: { tokenHash: hashToken(token) }, include: { participant: true } });
    assert.equal(l.participant.projectId, v.id);
  }
});

test("toVideo refuses a story of another account", async () => {
  const { kept } = await keptPart();
  const other = await newAccount();
  assert.deepEqual(await keepToVideo(other.id, kept, "talk", null), { error: "이 이야기를 찾을 수 없어요." });
  assert.equal(await db.project.count({ where: { keepFromId: kept } }), 0);
  assert.deepEqual(await keepVideoState(other.id, kept), { ok: false, reason: "missing" });
});

test("toVideo refuses a part over 10 minutes", async () => {
  const { account, kept } = await keptPart({ secs: [400, 300] });
  assert.deepEqual(await keepToVideo(account.id, kept, "talk", null), { error: "10분이 넘는 이야기는 영상으로 만들 수 없어요." });
  assert.equal(await db.project.count({ where: { keepFromId: kept } }), 0);
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: false, reason: "long" });
});

test("a part without an approved text is not offered: keepVideoState says missing, as keepToVideo refuses it", async () => {
  const { account, kept } = await keptPart();
  await db.draftParagraph.deleteMany({ where: { draft: { projectId: kept } } });
  await db.draft.deleteMany({ where: { projectId: kept } });
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: false, reason: "missing" });
  assert.deepEqual(await keepToVideo(account.id, kept, "talk", null), { error: "이 이야기를 찾을 수 없어요." });
});

// A fast speaker: 590 s of recordings (within the 10-minute part) but a text that reads 700 s at 5 syllables a second.
const FAST = "가".repeat(3489); // + the 11 syllables of the second paragraph = 3,500 syllables = 700 s

/** A copy's next text, waiting to be decided (what approveText takes). */
async function pendingText(projectId: string, text: string) {
  await db.draft.create({
    data: { projectId, version: 2, status: "customer_review", kind: "own", title: "어린 시절", createdBy: "ai", checks: [], paragraphs: { create: [{ order: 0, text, sources: [], showingIds: [] }] } },
  });
}

test("a fast speaker's part (text 700 s, recordings 590 s) becomes a video priced as 10 minutes", async () => {
  const { account, kept } = await keptPart({ secs: [300, 290], text: FAST });
  assert.equal(KEEP_TEXT_MAX_SEC, 900);
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: true, videos: [] });
  linkOf(await keepToVideo(account.id, kept, "talk", null));
  const v = await copyOf(kept);
  assert.equal(v.targetSec, 600);
  assert.equal(v.paidAt, null);
  // the copy's own text (700 s) goes through approveText too
  await pendingText(v.id, FAST + "아버지는 배를 타셨어요.");
  await approveText(v.id, "own");
  const after = await db.project.findUniqueOrThrow({ where: { id: v.id } });
  assert.equal(after.targetSec, 600);
  // the copy's own payment, by the same steps as openStoryPayment (no payment is opened)
  const sec = await scriptSecOf(v.id);
  assert.equal(sec, 700);
  const price = scriptPrice(asKind(after.videoKind), sec);
  assert.equal(price.sec, 600);
  assert.equal(price.cents, scriptPrice("talking", 600).cents);
  assert.ok(price.cents > scriptPrice("talking", 540).cents);
  assert.equal(await db.payment.count({ where: { projectId: v.id } }), 0);
});

test("toVideo refuses text that reads over 15 minutes", async () => {
  const { account, kept } = await keptPart({ text: "가".repeat(4600) }); // 4,611 syllables = 922 s
  assert.deepEqual(await keepToVideo(account.id, kept, "talk", null), { error: "글을 조금 줄여 주세요." });
  assert.equal(await db.project.count({ where: { keepFromId: kept } }), 0);
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: false, reason: "long" });
});

test("approveText on a video copy refuses a text over 900 s", async () => {
  const { account, kept } = await keptPart();
  linkOf(await keepToVideo(account.id, kept, "talk", null));
  const v = await copyOf(kept);
  await pendingText(v.id, "가".repeat(4600));
  await assert.rejects(approveText(v.id, "own"), /글을 조금 줄여 주세요\./);
});

test("approveText on a 7-step story that is not a copy still refuses over 620 s", async () => {
  const a = await newAccount();
  const p = await createStory(a.id, { service: "talk", steps7: true, videoKind: "talking" });
  await pendingText(p.id, FAST); // 700 s
  await assert.rejects(approveText(p.id, "own"), /글을 조금 줄여 주세요\./);
});

test("toVideo story needs gender", async () => {
  const { account, kept } = await keptPart();
  assert.deepEqual(await keepToVideo(account.id, kept, "story", null), { error: "말씀하신 분을 골라 주세요." });
  assert.equal(await db.project.count({ where: { keepFromId: kept } }), 0);
  linkOf(await keepToVideo(account.id, kept, "story", "f"));
  const v = await copyOf(kept);
  assert.equal(v.tellerGender, "f");
  assert.equal(v.videoKind, "pictures");
  assert.equal(v.service, "story");
  assert.equal(v.paidAt, null);
});

test("toVideo waits for another unpaid video", async () => {
  const { account, kept } = await keptPart();
  const p = await db.project.create({
    data: { code: `TV${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, flow: "v9", accountId: account.id, service: "story", steps7: true, status: "telling", participants: { create: { role: "subject", name: "x" } } },
    include: { participants: true },
  });
  await db.telling.create({ data: { projectId: p.id, participantId: p.participants[0].id, kind: "text", part: "story", text: "쓰던 이야기" } });
  assert.deepEqual(await keepToVideo(account.id, kept, "talk", null), { busy: true });
  assert.equal(await db.project.count({ where: { keepFromId: kept } }), 0);
});

test("toVideo reuses an empty story being written", async () => {
  const { account, kept } = await keptPart();
  const p = await db.project.create({
    data: { code: `TV${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, flow: "v9", accountId: account.id, service: "story", steps7: true, status: "telling", participants: { create: { role: "subject", name: "고객" } } },
  });
  linkOf(await keepToVideo(account.id, kept, "talk", null));
  const v = await copyOf(kept);
  assert.equal(v.id, p.id);
  assert.equal(v.status, "look_confirm");
  assert.equal(v.service, "talk");
  // the empty story's subject had no real name: the kept part's teller name is copied
  const sub = await db.participant.findFirstOrThrow({ where: { projectId: v.id, role: "subject" } });
  assert.equal(sub.name, "김순자");
  assert.equal(await db.telling.count({ where: { projectId: v.id } }), 2);
});

test("ownVoice allowed only for untouched text", async () => {
  const { account, kept } = await keptPart();
  linkOf(await keepToVideo(account.id, kept, "talk", null));
  const first = await copyOf(kept);
  assert.equal(await ownVoiceAllowed(first.id), true);
  assert.equal(await ownVoicePossible(first), true);
  // the first copy is canceled, the kept text is fixed by the customer, and a new copy is made
  await db.project.update({ where: { id: first.id }, data: { canceledAt: new Date() } });
  assert.equal(await keepEditText(kept, "고친 글이에요.\n\n둘째 문단이에요."), true);
  linkOf(await keepToVideo(account.id, kept, "talk", null));
  const second = await copyOf(kept);
  assert.notEqual(second.id, first.id);
  assert.equal(await ownVoiceAllowed(second.id), false);
  assert.equal(second.narrationVoice, null);
  assert.equal(await ownVoicePossible(second), false);
});

test("ownVoicePossible is unchanged for a story that is not a copy", async () => {
  const a = await newAccount();
  const p = await db.project.create({
    data: { code: `TV${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, flow: "v9", accountId: a.id, service: "talk", steps7: true, status: "look_confirm", textMode: "own", participants: { create: { role: "subject", name: "x" } } },
    include: { participants: true },
  });
  await db.telling.create({ data: { projectId: p.id, participantId: p.participants[0].id, kind: "voice", part: "story", audioPath: `${p.id}/1-x.m4a`, durationSec: 30 } });
  // a text the customer changed does not matter outside copies (as before)
  await db.draft.create({ data: { projectId: p.id, version: 1, status: "approved", kind: "own", title: "t", createdBy: "customer", checks: [], paragraphs: { create: [{ order: 0, text: "가나다", sources: [], showingIds: [] }] } } });
  assert.equal(await ownVoicePossible(p), true);
  assert.equal(await ownVoicePossible({ ...p, textMode: "polished" }), false);
});

test("keepUsage ignores video copies", async () => {
  const { account, kept } = await keptPart();
  const before = await keepUsage(account.id);
  linkOf(await keepToVideo(account.id, kept, "talk", null));
  assert.deepEqual(await keepUsage(account.id), before);
});

test("keepVideoState lists the copies of a kept part", async () => {
  const { account, kept } = await keptPart();
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: true, videos: [] });
  linkOf(await keepToVideo(account.id, kept, "talk", null));
  const v = await copyOf(kept);
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: true, videos: [{ id: v.id, service: "talk", paid: false, delivered: false }] });
  await db.project.update({ where: { id: v.id }, data: { paidAt: new Date(), status: "delivered" } });
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: true, videos: [{ id: v.id, service: "talk", paid: true, delivered: true }] });
  // paid, not delivered yet
  await db.project.update({ where: { id: v.id }, data: { status: "making" } });
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: true, videos: [{ id: v.id, service: "talk", paid: true, delivered: false }] });
  await db.project.update({ where: { id: v.id }, data: { status: "delivered" } });
  // a copy the customer took off 내 영상 is not listed
  await db.project.update({ where: { id: v.id }, data: { hiddenAt: new Date() } });
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: true, videos: [] });
  // an unpaid copy put aside (stoppedAt) is not listed either
  linkOf(await keepToVideo(account.id, kept, "story", "f"));
  const w = await copyOf(kept);
  assert.notEqual(w.id, v.id);
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: true, videos: [{ id: w.id, service: "story", paid: false, delivered: false }] });
  await db.project.update({ where: { id: w.id }, data: { stoppedAt: new Date() } });
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: true, videos: [] });
  await db.project.update({ where: { id: kept }, data: { status: "telling" } });
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: false, reason: "not_kept" });
});

test("toVideo makes a fresh copy after the kept text was fixed", async () => {
  const { account, kept } = await keptPart();
  linkOf(await keepToVideo(account.id, kept, "talk", null));
  const old = await copyOf(kept);
  assert.equal(await keepEditText(kept, "새로 고친 글이에요."), true);
  const link = linkOf(await keepToVideo(account.id, kept, "talk", null));
  const fresh = await db.project.findFirstOrThrow({
    where: { keepFromId: kept },
    orderBy: { createdAt: "desc" },
    include: { drafts: { where: { status: "approved" }, include: { paragraphs: { orderBy: { order: "asc" } } } } },
  });
  assert.notEqual(fresh.id, old.id);
  assert.equal(fresh.paidAt, null);
  assert.deepEqual(fresh.drafts[0].paragraphs.map((p) => p.text), ["새로 고친 글이에요."]);
  const { hashToken } = await import("../tokens");
  const l = await db.accessLink.findFirstOrThrow({ where: { tokenHash: hashToken(link.slice(3)) }, include: { participant: true } });
  assert.equal(l.participant.projectId, fresh.id);
  // the old copy is put aside (kept, not deleted) and no longer listed
  const after = await db.project.findUniqueOrThrow({ where: { id: old.id } });
  assert.ok(after.stoppedAt);
  assert.equal(after.hiddenAt, null);
  assert.deepEqual(await keepVideoState(account.id, kept), { ok: true, videos: [{ id: fresh.id, service: "talk", paid: false, delivered: false }] });
  // a second tap now opens the fresh copy
  linkOf(await keepToVideo(account.id, kept, "talk", null));
  assert.equal(await db.project.count({ where: { keepFromId: kept } }), 2);
});

test("the part erased while its recordings are being copied: no video, no files left", async () => {
  const { eraseStory } = await import("../erase");
  const { account, kept } = await keptPart();
  const before = new Set(readdirSync(dir));
  let n = 0;
  const r = await keepToVideo(account.id, kept, "talk", null, async (key) => {
    const data = await loadFile(key);
    if (++n === 2) await eraseStory(account.id, kept, "keep");
    return data;
  });
  assert.deepEqual(r, { error: "이 이야기를 찾을 수 없어요." });
  assert.equal(await db.project.count({ where: { keepFromId: kept } }), 0);
  assert.deepEqual(readdirSync(dir).filter((x) => !before.has(x)).flatMap((x) => readdirSync(path.join(dir, x))), []);
});

test("another story opened while the recordings are being copied: refused, and the copied files go", async () => {
  const { account, kept } = await keptPart();
  const before = new Set(readdirSync(dir));
  const r = await keepToVideo(account.id, kept, "talk", null, async (key) => {
    if (!(await db.project.count({ where: { accountId: account.id, topic: "다른 이야기" } }))) {
      const o = await createStory(account.id, { topic: "다른 이야기", steps7: true });
      await db.telling.create({ data: { projectId: o.id, participantId: (await db.participant.findFirstOrThrow({ where: { projectId: o.id } })).id, kind: "voice", text: "말씀" } });
    }
    return loadFile(key);
  });
  assert.deepEqual(r, { busy: true });
  assert.deepEqual(readdirSync(dir).filter((x) => !before.has(x)).flatMap((x) => readdirSync(path.join(dir, x))), []);
});

test("an erase and a video copy take the same lock", async () => {
  const { eraseStory } = await import("../erase");
  const { account, kept } = await keptPart();
  const locks = async (go: () => Promise<unknown>) => {
    const seen: string[] = [];
    const own = db.$transaction.bind(db);
    // every transaction's raw statements, as they are sent
    (db as unknown as { $transaction: unknown }).$transaction = (f: unknown, o: unknown) =>
      typeof f !== "function"
        ? (own as (a: unknown, b: unknown) => unknown)(f, o)
        : own((tx) => f(new Proxy(tx, { get: (t, k) => (k === "$executeRaw" ? (s: TemplateStringsArray, ...v: unknown[]) => (seen.push(String(v[0])), t.$executeRaw(s, ...v)) : Reflect.get(t, k)) })) as Promise<unknown>, o as object);
    try {
      await go();
    } finally {
      (db as unknown as { $transaction: unknown }).$transaction = own;
    }
    return seen;
  };
  const lock = `keep_to_video:${account.id}`;
  assert.ok((await locks(() => keepToVideo(account.id, kept, "talk", null))).includes(lock));
  assert.ok((await locks(() => eraseStory(account.id, kept, "keep"))).includes(lock));
  assert.equal(await db.project.count({ where: { keepFromId: kept, erasedAt: null } }), 0);
});

test("[지우기] says truly what happens to the videos made from the part", async () => {
  const { videosMadeFrom } = await import("./toVideo");
  const { account, kept } = await keptPart();
  assert.deepEqual(await videosMadeFrom(account.id, kept), { unpaid: false, paid: false });
  await createStory(account.id, { keepFromId: kept, service: "story" });
  assert.deepEqual(await videosMadeFrom(account.id, kept), { unpaid: true, paid: false });
  // put aside: the erase takes it too
  await db.project.updateMany({ where: { keepFromId: kept }, data: { stoppedAt: new Date() } });
  assert.deepEqual(await videosMadeFrom(account.id, kept), { unpaid: true, paid: false });
  await createStory(account.id, { keepFromId: kept, service: "talk", paidAt: new Date() });
  assert.deepEqual(await videosMadeFrom(account.id, kept), { unpaid: true, paid: true });
  const { eraseStory } = await import("../erase");
  await eraseStory(account.id, kept, "keep");
  assert.deepEqual(await videosMadeFrom(account.id, kept), { unpaid: false, paid: true });
});

test("a story code taken this moment by another new story: tried again, for a new story and for a video copy", async () => {
  const { account, kept } = await keptPart();
  const p = db.project as unknown as { create: (a: { data: { code: string } }) => Promise<unknown> };
  const create = p.create.bind(db.project);
  let left = 2;
  // another story takes the very code just before this one is written, twice
  p.create = async (a) => {
    if (left-- > 0) await create({ data: { code: a.data.code, canceledAt: new Date() } as { code: string } });
    return create(a);
  };
  try {
    await createStory(account.id, { topic: "새 이야기", stage: 1 });
  } finally {
    p.create = create;
  }
  assert.equal(left, -1);
  await db.project.updateMany({ where: { accountId: account.id, service: null }, data: { stoppedAt: new Date() } });

  // the copy is written in one transaction, which the failed create ends: all of it again, and one set of files
  const d = db as unknown as { $transaction: (...x: unknown[]) => Promise<unknown> };
  const own = d.$transaction.bind(db);
  let once = true;
  d.$transaction = (...x) => {
    if (typeof x[0] === "function" && once) {
      once = false;
      return Promise.reject(Object.assign(new Error("taken"), { code: "P2002", meta: { driverAdapterError: { cause: { constraint: { index: "Project_code_key" } } } } }));
    }
    return own(...x);
  };
  try {
    linkOf(await keepToVideo(account.id, kept, "talk", null));
  } finally {
    d.$transaction = own;
  }
  assert.equal(once, false);
  assert.equal(await db.project.count({ where: { keepFromId: kept } }), 1);
  assert.equal(readdirSync(path.join(dir, (await copyOf(kept)).id)).length, 2);
});
