import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { test } from "node:test";
import { GUIDES, guideFile, guideTime } from "./guides";

test("사용법 영상: six in order, each with its video and picture in public", () => {
  assert.deepEqual(GUIDES.map((g) => g.n), [1, 2, 3, 4, 5, 6]);
  for (const g of GUIDES) {
    for (const ext of ["mp4", "jpg"] as const) assert.ok(existsSync(`public${guideFile(g.n, ext)}`), guideFile(g.n, ext));
    assert.ok(statSync(`public${guideFile(g.n, "mp4")}`).size < 12_000_000, "light enough for a phone");
  }
});

test("사용법 영상: the length in words", () => {
  assert.equal(guideTime(92), "1분 32초");
  assert.equal(guideTime(120), "2분");
});
