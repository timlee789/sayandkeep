import test from "node:test";
import assert from "node:assert/strict";
import { promises } from "./Promise";

/** /promise must say what the site does: a paid 영상·사진 편집 cannot be canceled (lib/customer.ts canCancel). */
test("the refund promise names the one thing that cannot be canceled", () => {
  assert.deepEqual(promises("")[0], [
    "이야기 영상은 그림을 그리기 전에 전액 환불",
    "이야기 영상은 장면 그림을 그리기 시작하기 전에는 언제든 취소하실 수 있고, 내신 돈을 모두 돌려 드려요. 영상·사진 편집은 결제하시면 바로 시작해서 취소하실 수 없어요.",
  ]);
});
