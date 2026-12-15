import { test } from "node:test";
import assert from "node:assert/strict";
import { asVideoChoice, startsWithKeep } from "./choose";

test("story and talk links, old or new, open the /video list", () => {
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

test("stop-and-start / old login choice: story and talk open the /video list, clips do not", () => {
  // stopAndStart passes (service, null); afterLogin passes (svc || null, svc ? null : kind)
  assert.equal(startsWithKeep("story", null), true);
  assert.equal(startsWithKeep("talk", null), true);
  assert.equal(startsWithKeep("clips", null), false);
  assert.equal(startsWithKeep(null, "talking"), true);
});

test("asVideoChoice: which of the two videos a link, a login choice or a wish cookie means", () => {
  assert.equal(asVideoChoice("story"), "story");
  assert.equal(asVideoChoice("talk"), "talk");
  assert.equal(asVideoChoice(null, "pictures"), "story");
  assert.equal(asVideoChoice(null, "talking"), "talk");
  // "1" is the wish cookie of a plain 이야기 저장하기 start
  for (const x of ["clips", "keep", "1", "", "STORY", null, undefined, ["story", "talk"]]) assert.equal(asVideoChoice(x), null, String(x));
  assert.equal(asVideoChoice("clips", "pictures"), null); // the service says it, not the kind
  assert.equal(asVideoChoice(null, "clips"), null);
  assert.equal(asVideoChoice(null, null), null);
});
