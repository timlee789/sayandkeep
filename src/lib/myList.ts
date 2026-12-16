import { isWaiting } from "@/components/v9/steps";

/**
 * 내 영상 (Tim 2026-12-16 "심플하고 직관적인 UI"): every story is in one of four places.
 *   you    — the customer has something to do: what it is, and one button that says what it opens
 *   making — we are working: nothing to do
 *   done   — a finished video
 *   rest   — put aside or canceled: folded away at the bottom
 */
export type MyItem = {
  status: string;
  videoKind: string | null;
  steps7: boolean;
  making: string;
  layoutC: boolean;
  paidAt: Date | null;
  canceledAt: Date | null;
  stoppedAt: Date | null;
};
/** `ok`: something we made waits for the customer's yes (the sign says 확인해 주세요); the other things to do are theirs to add. */
export type Place = { group: "you" | "making" | "done" | "rest"; line: string; label?: string; ok?: boolean };

const YOURS: Record<string, [line: string, label: string]> = {
  video_customer_review: ["영상이 나왔어요", "영상 보러 가기"],
  clips_final_review: ["영상이 나왔어요", "영상 보러 가기"],
  edit_review: ["편집한 영상이 나왔어요", "편집한 영상 보기"],
  pictures_review: ["그림이 나왔어요", "그림 보러 가기"],
  reading: ["글을 읽어 녹음해 주세요", "녹음하러 가기"],
  voice_reading: ["글을 읽어 녹음해 주세요", "녹음하러 가기"],
  voice_pick: ["목소리를 골라 주세요", "목소리 고르기"],
  voice_script: ["목소리로 읽을 글을 봐 주세요", "글 보러 가기"],
  clips_upload: ["영상을 올려 주세요", "영상 올리기"],
  clips_questions: ["몇 가지만 여쭤볼게요", "대답하러 가기"],
};

/** `photos`: screen C, where that step asks for the customer's photos instead of showing pictures. `chosen`: picked on the old first page, not paid. */
export function placeOf(p: MyItem, { chosen = false, photos = false }: { chosen?: boolean; photos?: boolean } = {}): Place {
  if (p.canceledAt) return { group: "rest", line: "그만둔 영상" };
  if (p.status === "done" || p.status === "delivered") return { group: "done", line: "" };
  if (p.stoppedAt && !p.paidAt) return { group: "rest", line: "쉬는 이야기" };
  if (p.status === "pictures_review" && photos) return { group: "you", line: "넣고 싶은 사진이 있으세요?", label: "사진 고르러 가기" };
  const yours = YOURS[p.status];
  if (yours) return { group: "you", line: yours[0], label: yours[1], ok: /_(review|script)$/.test(p.status) };
  if (!p.paidAt && chosen && !p.steps7) return { group: "you", line: "결제하시면 시작해요", label: "결제하기" };
  // a failed hearing is told again by the customer; every other failure is ours to mend
  if (p.status !== "hearing_failed" && (isWaiting(p.status) || /^(pictures|final|edit)_(making|tim_review)/.test(p.status))) return { group: "making", line: "다 되면 알려 드려요" };
  return { group: "you", line: "하시던 이야기예요", label: "이어서 하기" };
}
