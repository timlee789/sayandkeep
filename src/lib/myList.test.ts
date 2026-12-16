import assert from "node:assert/strict";
import { test } from "node:test";
import { placeOf, type MyItem } from "./myList";

const day = new Date("2026-12-01T12:00:00Z");
const item = (over: Partial<MyItem>): MyItem => ({ status: "telling", videoKind: "pictures", steps7: true, making: "v4", layoutC: false, paidAt: day, canceledAt: null, stoppedAt: null, ...over });

test("a finished video is done, whichever way it was made", () => {
  for (const status of ["done", "delivered"]) for (const steps7 of [true, false]) assert.equal(placeOf(item({ status, steps7 })).group, "done");
});

test("what waits for the customer says so and names its button", () => {
  assert.deepEqual(placeOf(item({ status: "video_customer_review" })), { group: "you", line: "영상이 나왔어요", label: "영상 보러 가기", ok: true });
  assert.equal(placeOf(item({ status: "reading" })).group, "you");
  assert.equal(placeOf(item({ status: "edit_review", videoKind: "clips" })).label, "편집한 영상 보기");
  assert.equal(placeOf(item({ status: "clips_upload", videoKind: "clips" })).group, "you");
  assert.equal(placeOf(item({ status: "pictures_review" })).label, "그림 보러 가기");
});

test("확인해 주세요 only where something we made waits for a yes", () => {
  for (const status of ["video_customer_review", "clips_final_review", "edit_review", "pictures_review", "voice_script"]) assert.equal(placeOf(item({ status })).ok, true, status);
  for (const status of ["clips_questions", "clips_upload", "reading", "telling"]) assert.ok(!placeOf(item({ status })).ok, status);
  assert.ok(!placeOf(item({ status: "pictures_review" }), { photos: true }).ok);
});

test("a story still being told goes on; a failed hearing needs the customer too", () => {
  assert.deepEqual(placeOf(item({ paidAt: null })), { group: "you", line: "하시던 이야기예요", label: "이어서 하기" });
  assert.equal(placeOf(item({ paidAt: null, status: "hearing_failed" })).group, "you");
});

test("while we work there is nothing to do", () => {
  for (const status of ["scenario_generating", "pictures_tim_review", "video_rendering", "video_tim_review", "final_making", "clips_looking", "clips_comment"]) assert.equal(placeOf(item({ status })).group, "making", status);
  assert.equal(placeOf(item({ status: "polishing", paidAt: null })).group, "making");
});

test("put aside or canceled goes to the fold, even when it was finished being told", () => {
  assert.equal(placeOf(item({ canceledAt: day, status: "video_rendering" })).group, "rest");
  assert.equal(placeOf(item({ canceledAt: day, status: "delivered" })).group, "rest");
  assert.equal(placeOf(item({ stoppedAt: day, paidAt: null })).group, "rest");
});

test("an old story chosen but not paid asks for the payment", () => {
  assert.equal(placeOf(item({ steps7: false, paidAt: null }), { chosen: true }).label, "결제하기");
});
