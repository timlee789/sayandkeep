import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as erase.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("numbers.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { db } from "../db";
import type { Prisma } from "@/generated/prisma/client";
import { dayStartNY, nyDate, previousDay } from "./day";
import { opsDaily } from "./numbers";

/** The numbers of the day for the morning report: people, not stories; no personal data; tests apart. */
const NOW = new Date();
const HOUR = 3600 * 1000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR);
const TODAY = dayStartNY(nyDate(NOW));
const YESTERDAY = dayStartNY(previousDay(nyDate(NOW)));
const rand = () => Math.random().toString(36).slice(2, 8);

const accounts: string[] = [];
test.after(async () => {
  const own = { project: { accountId: { in: accounts } } };
  await db.job.deleteMany({ where: own });
  await db.event.deleteMany({ where: own });
  await db.textTodo.deleteMany({ where: own });
  await db.telling.deleteMany({ where: own });
  await db.participant.deleteMany({ where: own });
  await db.project.deleteMany({ where: { accountId: { in: accounts } } });
  await db.invite.deleteMany({ where: { accountId: { in: accounts } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
});

async function person(o: Partial<Prisma.AccountUncheckedCreateInput> = {}) {
  const phone = `+1555016${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const a = await db.account.create({ data: { phone, createdAt: ago(24 * 30), ...o } });
  accounts.push(a.id);
  return a;
}
const story = (accountId: string, o: Partial<Prisma.ProjectUncheckedCreateInput>) =>
  db.project.create({ data: { code: `ON${Date.now().toString(36)}${rand()}`, accountId, service: "story", createdAt: ago(24 * 20), ...o } });
const keep = (accountId: string, keptAt: Date) => story(accountId, { service: "keep", status: "kept", keptAt });
const numbers = (...ids: string[]) => opsDaily(NOW, { accountIds: ids });

test("no personal data reaches the file", async () => {
  const a = await person({ name: "홍길동시험" });
  const p = await story(a.id, {
    status: "video_comment", paidAt: ago(30), topic: "표시주제", videoComment: "표시의견 https://example.com/x", pilotNote: "표시메모", lookWords: "표시모습",
    participants: { create: { role: "subject", name: "표시참가자" } },
  });
  const who = await db.participant.findFirstOrThrow({ where: { projectId: p.id } });
  await db.telling.create({ data: { projectId: p.id, participantId: who.id, kind: "voice", part: "story", text: "표시글", durationSec: 5 } });
  const d = await numbers(a.id);
  assert.equal(d.open.length, 1);
  assert.equal(d.open[0].code, p.code);
  const text = JSON.stringify(d);
  for (const mark of ["홍길동", a.phone, a.phone.slice(-7), "표시", "http", a.id, p.id]) assert.ok(!text.includes(mark), mark);
});

test("the funnel counts people, not stories", async () => {
  const a = await person({ firstLoginAt: ago(24 * 5), lastLoginAt: ago(5) });
  await db.invite.create({ data: { accountId: a.id, token: `t${rand()}${rand()}`, openedAt: ago(5), opens: 1 } });
  await keep(a.id, ago(24 * 5));
  await keep(a.id, ago(24 * 4));
  const v = await story(a.id, { status: "delivered", paidAt: ago(24 * 3), picturesAt: ago(24 * 2.5), deliveredAt: ago(24 * 2) });
  await db.event.create({ data: { projectId: v.id, type: "video_opened", detail: {} } });
  const { beta } = await numbers(a.id);
  assert.deepEqual(beta, { invited: 1, entered: 1, opened: 1, recorded: 1, kept: 1, videoStarted: 1, delivered: 1, watched: 1, keptOnly: 0, clipsStarted: 0, clipsDelivered: 0 });
});

test("a guest counts on the day they first come in, not when Tim makes the link", async () => {
  const noon = new Date(YESTERDAY.getTime() + 12 * HOUR);
  const waiting = await person({ createdAt: noon });
  await db.invite.create({ data: { accountId: waiting.id, token: `t${rand()}${rand()}` } });
  const came = await person({ firstLoginAt: noon, lastLoginAt: NOW });
  const before = await person({ firstLoginAt: ago(24 * 9), lastLoginAt: noon });
  const d = await numbers(waiting.id, came.id, before.id);
  assert.equal(d.yesterday.entered, 1);
  assert.equal(d.beta.invited, 1);
  assert.equal(d.beta.entered, 2);
});

test("a person who kept a story and made no video", async () => {
  const a = await person();
  await keep(a.id, ago(24 * 5));
  const d = await numbers(a.id);
  assert.equal(d.beta.kept, 1);
  assert.equal(d.beta.keptOnly, 1);
  assert.equal(d.open.length, 0);
});

test("a clips edit is counted apart from the story videos", async () => {
  const a = await person();
  await story(a.id, { service: "clips", videoKind: "clips", status: "edit_making", paidAt: ago(3) });
  const { beta, open } = await numbers(a.id);
  assert.equal(beta.clipsStarted, 1);
  assert.equal(beta.videoStarted, 0);
  assert.equal(open[0].service, "clips");
  assert.equal(open[0].dueInHours, null); // the 24 hours are promised for the scene pictures only
});

test("test accounts are not customers", async () => {
  const a = await person({ isTest: true, firstLoginAt: new Date(YESTERDAY.getTime() + HOUR) });
  await keep(a.id, new Date(YESTERDAY.getTime() + 2 * HOUR));
  const p = await story(a.id, { status: "pictures_tim_review", paidAt: new Date(YESTERDAY.getTime() + 3 * HOUR) });
  await db.textTodo.create({ data: { projectId: p.id, kind: "pictures_ready" } });
  await db.job.create({ data: { projectId: p.id, type: "x", key: `ops-${rand()}${rand()}`, status: "done", model: "claude-opus", inputTokens: 1e6, createdAt: new Date(YESTERDAY.getTime() + 4 * HOUR) } });
  const d = await numbers(a.id);
  for (const [k, n] of [...Object.entries(d.beta), ...Object.entries(d.yesterday)]) assert.equal(n, 0, k);
  assert.equal(d.textsDue.count, 0);
  assert.deepEqual(d.tests, { accounts: 1, stories: 2 });
  assert.equal(d.open.length, 1);
  assert.equal(d.open[0].test, true);
});

test("yesterday is the New York day", async () => {
  const a = await person({ firstLoginAt: new Date(YESTERDAY.getTime() + HOUR) });
  await keep(a.id, new Date(YESTERDAY.getTime() - HOUR / 2)); // 23:30 the day before
  await keep(a.id, new Date(TODAY.getTime() - HOUR / 2)); // 23:30 yesterday
  await keep(a.id, new Date(TODAY.getTime() + HOUR / 2)); // 00:30 today
  const p = await story(a.id, { status: "scenario_generating", paidAt: new Date(TODAY.getTime() - HOUR) });
  await db.job.create({ data: { projectId: p.id, type: "x", key: `ops-${rand()}${rand()}`, status: "done", model: "claude-opus", inputTokens: 1e6, createdAt: new Date(TODAY.getTime() - HOUR) } });
  await db.job.create({ data: { projectId: p.id, type: "x", key: `ops-${rand()}${rand()}`, status: "done", model: "claude-opus", inputTokens: 1e6, createdAt: new Date(TODAY.getTime() + 1000) } });
  const d = await numbers(a.id);
  assert.equal(d.date, nyDate(NOW));
  assert.deepEqual(d.yesterday, { entered: 1, keepStarted: 0, kept: 1, videoStarted: 1, delivered: 0, erased: 0, aiUsd: 4 });
  assert.equal(d.open[0].aiUsd, 8);
});

test("a finished video counts once, on the day it was finished", async () => {
  const a = await person();
  const noon = (d: Date) => new Date(d.getTime() + 12 * HOUR);
  // finished the day before yesterday; Tim marked the text as sent yesterday, which moves deliveredAt
  const p = await story(a.id, { status: "delivered", paidAt: ago(24 * 5), deliveredAt: noon(YESTERDAY) });
  await db.textTodo.create({ data: { projectId: p.id, kind: "video_ready", status: "sent", createdAt: new Date(YESTERDAY.getTime() - HOUR), sentAt: noon(YESTERDAY) } });
  const q = await story(a.id, { status: "delivered", paidAt: ago(24 * 5), deliveredAt: noon(YESTERDAY) });
  await db.textTodo.create({ data: { projectId: q.id, kind: "video_ready", createdAt: noon(YESTERDAY) } });
  assert.equal((await numbers(a.id)).yesterday.delivered, 1);
});

test("an erased story is only yesterday's erase", async () => {
  const a = await person();
  await story(a.id, { service: "keep", status: "erased", keptAt: ago(24 * 5), erasedAt: new Date(YESTERDAY.getTime() + HOUR), hiddenAt: new Date() });
  const d = await numbers(a.id);
  assert.equal(d.yesterday.erased, 1);
  assert.equal(d.beta.kept, 0);
  assert.equal(d.beta.opened, 0);
  assert.equal(d.open.length, 0);
});

test("nothing is waited for: finished, put aside, hidden", async () => {
  const a = await person();
  await story(a.id, { status: "delivered", paidAt: ago(72), deliveredAt: ago(24) });
  await story(a.id, { status: "look_style", stoppedAt: ago(24) });
  await story(a.id, { status: "look_style", hiddenAt: ago(24) });
  assert.equal((await numbers(a.id)).open.length, 0);
});

test("the nearest promised time comes first, then the longest waiting", async () => {
  const a = await person();
  const moved = (hours: number) => ({ events: { create: { type: "topic", detail: {}, createdAt: ago(hours) } } });
  const waits = await story(a.id, { status: "look_style", ...moved(90) });
  const late = await story(a.id, { status: "pictures_tim_review", paidAt: ago(20), ...moved(2) });
  const shown = await story(a.id, { status: "pictures_review", paidAt: ago(30), picturesAt: ago(50), ...moved(50) });
  const { open } = await numbers(a.id);
  assert.deepEqual(open.map((x) => x.code), [late.code, waits.code, shown.code]);
  assert.equal(open[0].dueInHours, 4);
  assert.equal(open[0].next, "tim");
  assert.equal(open[0].hours, 2);
  assert.equal(open[2].dueInHours, null);
});

test("the 24 hours do not run while the customer reads the script, and start again after", async () => {
  const a = await person();
  const due = async (o: Partial<Prisma.ProjectUncheckedCreateInput>) => {
    const p = await story(a.id, { status: "collecting_assets", ...o });
    return (await numbers(a.id)).open.find((x) => x.code === p.code)!.dueInHours;
  };
  // adminBoard makes a reading of more than a day Tim's turn (a call), but no promise was broken
  assert.equal(await due({ status: "reading", paidAt: ago(30), events: { create: { type: "making_started", detail: {}, createdAt: ago(29) } } }), null);
  assert.equal(await due({ paidAt: ago(50), events: { create: { type: "reading_done", detail: {}, createdAt: ago(2) } } }), 22);
});

test("the 24 hours are only for who was told so: pictures that Tim looks at first", async () => {
  const a = await person();
  await story(a.id, { service: "talk", videoKind: "talking", status: "collecting_assets", paidAt: ago(3) });
  await story(a.id, { status: "collecting_assets", gatePictures: false, paidAt: ago(3) });
  assert.deepEqual((await numbers(a.id)).open.map((x) => x.dueInHours), [null, null]);
});

test("texts Tim has not sent yet, and the oldest one", async () => {
  const a = await person();
  const p = await story(a.id, { status: "pictures_review", paidAt: ago(30), picturesAt: ago(7) });
  await db.textTodo.create({ data: { projectId: p.id, kind: "pictures_ready", createdAt: ago(7) } });
  await db.textTodo.create({ data: { projectId: p.id, kind: "video_check", status: "sent", createdAt: ago(40) } });
  assert.deepEqual((await numbers(a.id)).textsDue, { count: 1, oldestHours: 7 });
});
