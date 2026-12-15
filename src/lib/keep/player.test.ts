import test from "node:test";
import assert from "node:assert/strict";
import { playerStep, PLAYER_START, type PlayerState, type PlayerEvent } from "./player";

/** Runs events in order from the start and returns every action plus the last state. */
function run(count: number, events: PlayerEvent[]) {
  let s: PlayerState = PLAYER_START;
  const done = [];
  for (const e of events) {
    const [next, action] = playerStep(s, e, count);
    s = next;
    done.push(action);
  }
  return { s, done };
}

test("pieces play one after another, then stop at the first piece", () => {
  const { s, done } = run(2, [{ type: "play", piece: 0 }, { type: "ended" }, { type: "ended" }]);
  assert.deepEqual(done, [{ load: 0 }, { load: 1 }, { stop: true }]);
  assert.equal(s.at, 0);
});

test("first error on a piece: open it again and go back to the same second", () => {
  const { done } = run(3, [{ type: "play", piece: 0 }, { type: "error", time: 42 }, { type: "metadata" }]);
  assert.deepEqual(done, [{ load: 0 }, { load: 0, again: true }, { seek: 42 }]);
});

test("an error at the very start reloads without jumping", () => {
  const { done } = run(1, [{ type: "play", piece: 0 }, { type: "error", time: 0 }, { type: "metadata" }]);
  assert.deepEqual(done, [{ load: 0 }, { load: 0, again: true }, null]);
});

// The parked review finding: after two failures on one piece, the next piece must start at its beginning.
test("two errors on one piece: the next piece starts from 0, not from the old second", () => {
  const { s, done } = run(3, [
    { type: "play", piece: 0 },
    { type: "error", time: 42 },
    { type: "error", time: 0 },
    { type: "metadata" },
  ]);
  assert.deepEqual(done, [{ load: 0 }, { load: 0, again: true }, { load: 1 }, null]);
  assert.equal(s.at, 1);
  assert.equal(s.resume, null);
});

test("two errors on the last piece: stop and say it cannot be played", () => {
  const { done } = run(1, [{ type: "play", piece: 0 }, { type: "error", time: 7 }, { type: "error", time: 0 }, { type: "metadata" }]);
  assert.deepEqual(done, [{ load: 0 }, { load: 0, again: true }, { stop: true, broken: true }, null]);
});

test("pressing play again drops a waiting jump", () => {
  const { done } = run(2, [{ type: "play", piece: 1 }, { type: "error", time: 30 }, { type: "play", piece: 0 }, { type: "metadata" }]);
  assert.deepEqual(done, [{ load: 1 }, { load: 1, again: true }, { load: 0 }, null]);
});

test("each piece gets its own one reload", () => {
  const { done } = run(2, [
    { type: "play", piece: 0 },
    { type: "error", time: 5 },
    { type: "metadata" },
    { type: "ended" },
    { type: "error", time: 9 },
    { type: "metadata" },
  ]);
  assert.deepEqual(done, [{ load: 0 }, { load: 0, again: true }, { seek: 5 }, { load: 1 }, { load: 1, again: true }, { seek: 9 }]);
});
