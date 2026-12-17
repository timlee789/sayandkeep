import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as erase.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("different.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { db } from "../db";
import type { Prisma } from "@/generated/prisma/client";
import { reportClipsDifferent } from "./clock";

/** /promise: a finished video that came out different is mended when the customer says so within 3 days — ③ too. */
const DAY = 24 * 3600 * 1000;
const NOW = new Date();
const made: string[] = [];
test.after(async () => {
  await db.event.deleteMany({ where: { projectId: { in: made } } });
  await db.project.deleteMany({ where: { id: { in: made } } });
});

async function finished(daysAgo: number, o: Partial<Prisma.ProjectUncheckedCreateInput> = {}) {
  const p = await db.project.create({
    data: { code: `DF${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, videoKind: "clips", status: "delivered", deliveredAt: new Date(NOW.getTime() - daysAgo * DAY), ...o },
  });
  made.push(p.id);
  return p;
}
const now = (id: string) => db.project.findUniqueOrThrow({ where: { id }, select: { status: true, videoComment: true } });
const told = (id: string) => db.event.count({ where: { projectId: id, type: "clips_final_comment" } });

test("within 3 days: the words go to Tim, and his alert has its event", async () => {
  const p = await finished(2.9);
  assert.deepEqual(await reportClipsDifferent(p.id, "  3분쯤 글자가 틀렸어요  ", NOW), {});
  assert.deepEqual(await now(p.id), { status: "clips_comment", videoComment: "3분쯤 글자가 틀렸어요" });
  assert.equal(await told(p.id), 1);
});

test("after 3 days: a plain answer, nothing changes", async () => {
  const p = await finished(3.1);
  const r = await reportClipsDifferent(p.id, "글자가 틀렸어요", NOW);
  assert.match(r.refused ?? "", /3일.*\[도움\]/);
  assert.deepEqual(await now(p.id), { status: "delivered", videoComment: null });
  assert.equal(await told(p.id), 0);
});

test("a second tap, another step, another kind of video and empty words change nothing", async () => {
  const twice = await finished(1);
  await reportClipsDifferent(twice.id, "하나", NOW);
  assert.ok((await reportClipsDifferent(twice.id, "둘", NOW)).refused);
  assert.equal((await now(twice.id)).videoComment, "하나");
  assert.equal(await told(twice.id), 1);

  for (const o of [{ status: "final_making" }, { videoKind: "pictures" }]) {
    const p = await finished(1, o);
    assert.ok((await reportClipsDifferent(p.id, "말", NOW)).refused);
    assert.equal((await now(p.id)).videoComment, null);
  }
  const blank = await finished(1);
  assert.ok((await reportClipsDifferent(blank.id, "   ", NOW)).refused);
  assert.equal((await now(blank.id)).status, "delivered");
});
