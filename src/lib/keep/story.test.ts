import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as scripts/clips-e2e.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("story.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { db } from "../db";
import { openDraft } from "../customer";
import { startKeep, keepInProgress, keepUsage } from "./story";
import { KEPT, keepMonthlyLimit } from "./rules";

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
