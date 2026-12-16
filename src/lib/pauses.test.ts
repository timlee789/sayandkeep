import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loudness, snapEnd, snapStart, speechEdges, STEP } from "./pauses";
import { clipOf, heardChars, splitBlock } from "./ownVoice";

/** levels from [seconds, dB] pieces */
const lv = (...parts: [number, number][]) => parts.flatMap(([s, d]) => Array<number>(Math.round(s / STEP)).fill(d));
// as in C06: the next sentence starts at 2.3 s, speech-to-text says 2.6 s
const two = lv([0.5, -85], [1.4, -18], [0.4, -75], [1.7, -18], [1, -85]);

test("the cut goes into the pause, so the first sound of a sentence is not lost", () => {
  const s = snapStart(two, 2.6)!;
  const e = snapEnd(two, 2.6)!;
  assert.ok(s <= 2.3 && s >= 1.9, String(s));
  assert.ok(e <= 2.3 && e >= 1.9, String(e));
  assert.ok(e <= s + 1e-9, "the same pause: nothing is heard twice");
});

test("no pause near: the cut stays where it was", () => {
  assert.equal(snapStart(lv([4, -18]), 2), null);
  assert.equal(snapStart(two, 3.3), null);
});

test("clipOf and splitBlock use the pauses", () => {
  const words = [{ w: "가정이", s: 0.5, e: 1.2 }, { w: "있었다", s: 1.2, e: 2.6 }, { w: "아내와", s: 2.6, e: 3.2 }, { w: "아이들", s: 3.2, e: 4 }];
  const h = heardChars(words);
  assert.ok(clipOf("아내와 아이들", h, 5)!.s > 2.3); // the bug: without the sound
  const b = clipOf("아내와 아이들", h, 5, two)!;
  const a = clipOf("가정이 있었다", h, 5, two)!;
  assert.ok(b.s <= 2.3 && b.s >= 1.9 && b.e >= 4);
  assert.ok(a.s <= 0.5 && a.e >= 1.9 && a.e <= 2.3);
  const cut = splitBlock(["가정이 있었다", "아내와 아이들"], words, 5, two);
  assert.ok(cut[0].e >= 1.9 && cut[0].e <= 2.3 && cut[0].e === cut[1].s);
});

test("speechEdges: the silence before and after the words, also over a noisy room", () => {
  const e = speechEdges(lv([1, -85], [3, -18], [2, -85]))!;
  assert.ok(e.start > 0.8 && e.start <= 1 && e.end >= 4 && e.end < 4.5);
  const n = speechEdges(lv([1, -42], [3, -14], [2, -42]))!;
  assert.ok(n.start > 0.8 && n.start <= 1 && n.end >= 4 && n.end < 4.5);
  assert.equal(speechEdges(lv([3, -90])), null);
});

test("loudness reads a real file", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pauses-"));
  try {
    const f = path.join(dir, "a.m4a");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=440:d=2", "-af", "adelay=1000,apad=pad_dur=1", "-ar", "48000", f]);
    const e = speechEdges(await loudness(f))!;
    assert.ok(Math.abs(e.start - 0.9) < 0.15 && Math.abs(e.end - 3.2) < 0.15, JSON.stringify(e));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
