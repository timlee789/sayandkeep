import test from "node:test";
import assert from "node:assert/strict";
import { KEEP, KEPT, KEEP_STORY_MAX_SEC, KEEP_TAKE_MAX_SEC, keepMonthlyLimit, keepOpenForAll, monthStartNY, notKeep } from "./rules";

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
  assert.equal(KEEP_TAKE_MAX_SEC, 900);
  assert.equal(KEEP_STORY_MAX_SEC, 1800);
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
