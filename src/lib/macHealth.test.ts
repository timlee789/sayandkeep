import test from "node:test";
import assert from "node:assert/strict";
import { beatIsOld, macHealth } from "./macHealth";

const NOW = new Date("2027-01-05T15:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);

test("a resting worker is not a stopped one", () => {
  assert.equal(macHealth(ago(0), null, NOW), "ok");
  assert.equal(macHealth(ago(59), null, NOW), "ok", "its next look is within the hour");
  assert.equal(macHealth(ago(3), ago(30), NOW), "ok", "it answered");
  assert.equal(macHealth(ago(40), ago(0.5), NOW), "ok", "just asked: give it a moment");
});

test("no answer to the bell, or no hourly look: stopped", () => {
  assert.equal(macHealth(ago(40), ago(3), NOW), "quiet", "a restart takes a minute or two");
  assert.equal(macHealth(ago(40), ago(10), NOW), "down");
  assert.equal(macHealth(ago(76), null, NOW), "down", "nobody opened a page, and the hourly look did not come");
  assert.equal(macHealth(null, null, NOW), "down");
});

test("the site asks only when the last beat is old", () => {
  assert.equal(beatIsOld(ago(0.5), NOW), false);
  assert.equal(beatIsOld(ago(2), NOW), true);
  assert.equal(beatIsOld(null, NOW), true);
});
