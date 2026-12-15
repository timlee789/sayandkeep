import { test } from "node:test";
import assert from "node:assert/strict";
import { startsWithKeep } from "./choose";

test("old story and talk links go to the keep start", () => {
  assert.equal(startsWithKeep("story", null), true);
  assert.equal(startsWithKeep("talk", null), true);
  assert.equal(startsWithKeep(null, "pictures"), true);
  assert.equal(startsWithKeep(null, "talking"), true);
});

test("clips and unknown links are not redirected", () => {
  assert.equal(startsWithKeep("clips", null), false);
  assert.equal(startsWithKeep(null, "editing"), false);
  assert.equal(startsWithKeep(null, null), false);
  assert.equal(startsWithKeep("clips", "pictures"), false);
});

test("stop-and-start / old login choice: story and talk go to keep, clips do not", () => {
  // stopAndStart passes (service, null); afterLogin passes (svc || null, svc ? null : kind)
  assert.equal(startsWithKeep("story", null), true);
  assert.equal(startsWithKeep("talk", null), true);
  assert.equal(startsWithKeep("clips", null), false);
  assert.equal(startsWithKeep(null, "talking"), true);
});
