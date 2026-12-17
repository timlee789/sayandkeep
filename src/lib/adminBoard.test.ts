import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as erase.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("adminBoard.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { adminBoard } from "./adminBoard";
import { db } from "./db";

/** Tim's list must hold only what still needs someone: not a story that ended days ago. */
const DAYS_AGO_3 = new Date(Date.now() - 3 * 24 * 3600 * 1000);
const made: string[] = [];
test.after(async () => {
  await db.event.deleteMany({ where: { projectId: { in: made } } });
  await db.project.deleteMany({ where: { id: { in: made } } });
});

/** A story that last moved three days ago. */
async function oldStory(status: string) {
  const p = await db.project.create({
    data: {
      code: `AB${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      status,
      events: { create: { type: "topic", detail: {}, createdAt: DAYS_AGO_3 } },
    },
  });
  made.push(p.id);
  return p.id;
}

for (const status of ["kept", "erased", "canceled"]) {
  test(`a ${status} story is over: not stuck, not on Tim's list`, async () => {
    const { rows, timTodo } = await adminBoard(await oldStory(status));
    assert.equal(rows[0].next, "end");
    assert.equal(rows[0].stuck, false);
    assert.equal(timTodo.length, 0);
  });
}

test("a story the AI left for three days is still stuck", async () => {
  const { rows, timTodo } = await adminBoard(await oldStory("scenario_generating"));
  assert.equal(rows[0].stuck, true);
  assert.equal(timTodo.length, 1);
});

// DEC-060: calling a customer is shown in 고객, the work on a story in 제작
for (const [status, area] of [["reading", "customer"], ["pictures_tim_review", "make"]] as const) {
  test(`the to-do of a ${status} story is shown in ${area}`, async () => {
    const id = await oldStory(status);
    await db.project.update({ where: { id }, data: { making: "v4" } });
    const { timTodo } = await adminBoard(id);
    assert.equal(timTodo.length, 1);
    assert.equal(timTodo[0].area, area);
  });
}

test("a customer who has not opened the pictures is to be called: shown in customer", async () => {
  const id = await oldStory("pictures_review");
  await db.project.update({ where: { id }, data: { making: "v4", picturesAt: DAYS_AGO_3 } });
  const { timTodo } = await adminBoard(id);
  assert.match(timTodo[0]?.todo ?? "", /전화 드리기/);
  assert.equal(timTodo[0].area, "customer");
});
