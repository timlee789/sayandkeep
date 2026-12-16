import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as erase.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("customer.erase.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { db } from "./db";
import { eraseMoney, hideStory, unhideStory } from "./customer";

const dir = mkdtempSync(path.join(os.tmpdir(), "customer-erase-test-"));
process.env.UPLOAD_DIR = dir;
process.env.FILE_CACHE_DIR = path.join(dir, "_cache");
delete process.env.R2_ACCESS_KEY_ID;
delete process.env.R2_SECRET_ACCESS_KEY;
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;
delete process.env.STRIPE_SECRET_KEY; // an erase closes open Stripe pages: never the real ones here
test.after(() => rm(dir, { recursive: true, force: true }));

async function story() {
  const phone = `+1555017${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(Date.now() % 1000).padStart(3, "0")}`;
  const a = await db.account.create({ data: { phone, name: "customer erase test" } });
  const p = await db.project.create({
    data: {
      participants: { create: { role: "subject", name: "x" } },
      code: `T${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, flow: "v9", accountId: a.id, service: "video", status: "telling",
    },
    include: { participants: true },
  });
  await db.telling.create({ data: { participantId: p.participants[0].id, projectId: p.id, kind: "voice", part: "story", audioPath: "x" } });
  return { a, p };
}

test("hideStory erases an unpaid video story", async () => {
  const { a, p } = await story();
  await hideStory(a.id, p.id);
  const after = await db.project.findUniqueOrThrow({ where: { id: p.id } });
  assert.equal(after.status, "erased");
  assert.notEqual(after.erasedAt, null);
  assert.equal(await db.telling.count({ where: { projectId: p.id } }), 0);
  // a second tap is a quiet no-op
  await hideStory(a.id, p.id);
});

test("unhideStory refuses an erased story", async () => {
  const { a, p } = await story();
  await hideStory(a.id, p.id);
  assert.equal(await unhideStory(p.id), false);
  const after = await db.project.findUniqueOrThrow({ where: { id: p.id } });
  assert.notEqual(after.hiddenAt, null);
});

test("unhideStory shows a hidden story that is not erased", async () => {
  const { p } = await story();
  await db.project.update({ where: { id: p.id }, data: { hiddenAt: new Date() } });
  assert.equal(await unhideStory(p.id), true);
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: p.id } })).hiddenAt, null);
});

/* Tim 2026-12-16 "지우는 버튼이 필요할것 같아요": paid stories too — given back first while nothing is being made, gone for good after. */
async function paidStory(status: string, cents = 2500) {
  const { a, p } = await story();
  await db.project.update({ where: { id: p.id }, data: { status, paidAt: new Date(), topic: "바다" } });
  const pay = await db.payment.create({ data: { accountId: a.id, projectId: p.id, amountCents: cents, status: "paid", provider: "fake", paidAt: new Date() } });
  return { a, p, pay };
}
const at = (id: string) => db.project.findUniqueOrThrow({ where: { id } });

for (const status of ["delivered", "done", "video_rendering", "video_customer_review"]) {
  test(`a paid story that is ${status} can be erased; the payment stays as it was`, async () => {
    const { a, p, pay } = await paidStory(status);
    assert.equal(eraseMoney(await at(p.id)), "kept");
    await hideStory(a.id, p.id, "kept");
    const after = await at(p.id);
    assert.notEqual(after.erasedAt, null);
    assert.equal(after.topic, null);
    assert.equal((await db.payment.findUniqueOrThrow({ where: { id: pay.id } })).status, "paid");
  });
}

test("a paid story before the pictures start is refunded, then erased", async () => {
  const { a, p, pay } = await paidStory("scenario_generating");
  assert.equal(eraseMoney(await at(p.id)), "refund");
  await hideStory(a.id, p.id, "refund");
  const after = await at(p.id);
  assert.notEqual(after.erasedAt, null);
  assert.notEqual(after.canceledAt, null);
  assert.equal((await db.payment.findUniqueOrThrow({ where: { id: pay.id } })).status, "refunded");
});

test("a refund was promised but the pictures have started meanwhile: nothing is erased", async () => {
  const { a, p, pay } = await paidStory("pictures_review");
  await assert.rejects(hideStory(a.id, p.id, "refund"));
  assert.equal((await at(p.id)).erasedAt, null);
  assert.equal((await db.payment.findUniqueOrThrow({ where: { id: pay.id } })).status, "paid");
});

test("another account cannot erase or refund a paid story", async () => {
  const { p, pay } = await paidStory("scenario_generating");
  const other = await story();
  await assert.rejects(hideStory(other.a.id, p.id, "refund"));
  assert.equal((await at(p.id)).canceledAt, null);
  assert.equal((await db.payment.findUniqueOrThrow({ where: { id: pay.id } })).status, "paid");
});

test("a kept recording is never canceled or erased through 내 영상", async () => {
  const { a, p } = await paidStory("telling", 0);
  await db.project.update({ where: { id: p.id }, data: { service: "keep" } });
  await assert.rejects(hideStory(a.id, p.id, "refund"));
  const after = await at(p.id);
  assert.equal(after.erasedAt, null);
  assert.equal(after.canceledAt, null);
});
