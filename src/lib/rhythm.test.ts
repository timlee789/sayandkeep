import test from "node:test";
import assert from "node:assert/strict";
import { AWAKE_MS, LATER_MS, rhythm, SWEEP_MS } from "./rhythm";
import { RING_GAP_MS } from "./bell";

const MIN = 60_000;

test("the worker rests when nothing was asked, and never rests while work goes on", () => {
  const r = rhythm(0);
  assert.equal(r.mode(0, true), "awake", "it looks once when it starts");
  assert.equal(r.mode(AWAKE_MS - 1, true), "awake");
  r.busy(AWAKE_MS - 1);
  assert.equal(r.mode(AWAKE_MS + 1, true), "awake", "work found: stay");
  r.looked(AWAKE_MS);
  assert.equal(r.mode(2 * AWAKE_MS, true), "rest");
});

test("a ring wakes it at once", () => {
  const r = rhythm(0);
  r.looked(20 * MIN);
  assert.equal(r.mode(21 * MIN, true), "rest");
  r.ring(21 * MIN);
  assert.equal(r.mode(21 * MIN, true), "awake");
  assert.equal(r.mode(21 * MIN + AWAKE_MS, true), "rest");
});

test("one more look 12 minutes after the last work: some of it comes due 5 or 10 minutes later", () => {
  const r = rhythm(0);
  r.busy(3 * MIN);
  r.looked(3 * MIN);
  assert.equal(r.mode(3 * MIN + LATER_MS - 1, true), "rest");
  assert.equal(r.mode(3 * MIN + LATER_MS, true), "sweep");
  r.looked(3 * MIN + LATER_MS);
  assert.equal(r.mode(3 * MIN + LATER_MS + 1, true), "rest", "once");
});

test("it looks around once an hour even when nobody rings", () => {
  const r = rhythm(0);
  const t = LATER_MS;
  r.looked(t);
  assert.equal(r.mode(t + SWEEP_MS - 1, true), "rest");
  assert.equal(r.mode(t + SWEEP_MS, true), "sweep");
  r.looked(t + SWEEP_MS);
  assert.equal(r.mode(t + SWEEP_MS + 1, true), "rest");
});

test("without a line to the bell it never rests: it looks every now and then by itself", () => {
  const r = rhythm(0);
  r.looked(0);
  assert.equal(r.mode(30 * MIN, false), "slow");
  assert.equal(r.mode(1, false), "awake");
});

test("a ring held back by the gap still finds the worker awake", () => {
  assert.ok(RING_GAP_MS + 30_000 < AWAKE_MS);
});
