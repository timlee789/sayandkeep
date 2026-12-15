import test from "node:test";
import assert from "node:assert/strict";
import { KEEP, KEPT, KEEP_STORY_MAX_SEC, KEEP_TAKE_MAX_SEC, KEEP_MAX_PARTS, keepMonthlyLimit, keepOpenForAll, monthStartNY, notKeep, real, bookTitle, keepWins } from "./rules";

test("monthStartNY", () => {
  assert.equal(monthStartNY(new Date("2026-12-14T12:00:00Z")).toISOString(), "2026-12-01T05:00:00.000Z");
  assert.equal(monthStartNY(new Date("2026-12-01T04:30:00Z")).toISOString(), "2026-11-01T04:00:00.000Z"); // New York is still Nov 30
});

test("monthStartNY across daylight saving", () => {
  assert.equal(monthStartNY(new Date("2026-03-20T12:00:00Z")).toISOString(), "2026-03-01T05:00:00.000Z"); // EST
  assert.equal(monthStartNY(new Date("2026-04-02T12:00:00Z")).toISOString(), "2026-04-01T04:00:00.000Z"); // EDT
  assert.equal(monthStartNY(new Date("2026-11-15T12:00:00Z")).toISOString(), "2026-11-01T04:00:00.000Z"); // still EDT on Nov 1
  assert.equal(monthStartNY(new Date("2026-01-01T03:00:00Z")).toISOString(), "2025-12-01T05:00:00.000Z");
});

test("limits", () => {
  assert.equal(KEEP_TAKE_MAX_SEC, 600);
  assert.equal(KEEP_STORY_MAX_SEC, 600);
  assert.equal(KEEP_MAX_PARTS, 3);
  assert.equal(KEEP, "keep");
  assert.equal(KEPT, "kept");
  assert.equal(keepMonthlyLimit(), 10);
});

test("env switches", () => {
  const old = { m: process.env.KEEP_MONTHLY_STORIES, o: process.env.KEEP_OPEN };
  try {
    process.env.KEEP_MONTHLY_STORIES = "3";
    assert.equal(keepMonthlyLimit(), 3);
    process.env.KEEP_MONTHLY_STORIES = "junk";
    assert.equal(keepMonthlyLimit(), 10);
    process.env.KEEP_OPEN = "all";
    assert.equal(keepOpenForAll(), true);
    process.env.KEEP_OPEN = "yes";
    assert.equal(keepOpenForAll(), false);
  } finally {
    if (old.m === undefined) delete process.env.KEEP_MONTHLY_STORIES; else process.env.KEEP_MONTHLY_STORIES = old.m;
    if (old.o === undefined) delete process.env.KEEP_OPEN; else process.env.KEEP_OPEN = old.o;
  }
});

test("notKeep keeps NULL service rows", () => {
  assert.deepEqual(notKeep, { OR: [{ service: null }, { service: { not: "keep" } }] });
});

test("real: empty, blanks and the placeholder are no name", () => {
  for (const n of [undefined, null, "", "   ", "고객", " 고객 "]) assert.equal(real(n), null);
  assert.equal(real(" 김영희 "), "김영희");
});

test("bookTitle: no name never prints 나님 or 가족님", () => {
  assert.equal(bookTitle("김영희", false), "김영희님의 이야기");
  assert.equal(bookTitle("김영희", true), "김영희님의 이야기");
  assert.equal(bookTitle("", false), "간직한 이야기");
  assert.equal(bookTitle("고객", false), "간직한 이야기");
  assert.equal(bookTitle("", true), "가족의 이야기");
  assert.equal(bookTitle(null, true), "가족의 이야기");
});

test("keepWins: only a keep wish with no video choice and no 'back' login", () => {
  const all = [false, true];
  for (const keep of all) for (const choice of all) for (const back of all) {
    assert.equal(keepWins({ keep, choice, back }), keep && !choice && !back, `keep=${keep} choice=${choice} back=${back}`);
  }
  assert.equal(keepWins({ keep: true, choice: false, back: false }), true);
  assert.equal(keepWins({ keep: true, choice: true, back: false }), false);
  assert.equal(keepWins({ keep: true, choice: false, back: true }), false);
  assert.equal(keepWins({ keep: false, choice: false, back: false }), false);
});
