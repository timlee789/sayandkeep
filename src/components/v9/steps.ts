export const STEPS = ["이야기", "글 다듬기", "장면", "영상"];

/**
 * The whole way, in small parts (Tim 2026-12-01: "현재 고객이 어떤 위치에 있는지"), for the map at the top.
 * `you`: the customer has something to do (otherwise we do it). `maybe`: only when needed.
 * `look`: a done part that can be looked at again (read only).
 */
export type Part = { step: number; title: string; you: boolean; statuses: string[]; maybe?: boolean; look?: "topic" | "text" | "scenes" };
export const PARTS: Part[] = [
  { step: 0, title: "주제 말하기", you: true, statuses: [], look: "topic" },
  { step: 0, title: "이야기 말하기", you: true, statuses: ["telling"] },
  { step: 0, title: "잘 안 들린 곳 확인", you: true, statuses: ["hearing", "hearing_failed", "unclear"], maybe: true },
  { step: 1, title: "말씀 그대로의 글 보기", you: true, statuses: ["own_making", "own_review"], look: "text" },
  { step: 1, title: "AI가 다듬은 글 읽고 고칠 곳 말하기", you: true, statuses: ["polishing", "draft_tim_review", "draft_failed", "draft_customer_review", "fixing", "fix_review"], maybe: true },
  { step: 2, title: "영상 길이 정하기", you: true, statuses: ["scenario_length"], maybe: true },
  { step: 2, title: "영상 장면 보기", you: true, statuses: ["scenario_generating", "scenario_tim_review", "scenario_failed", "scenario_customer_review", "scenario_revising", "scenario_revision_tim"], look: "scenes" },
  { step: 2, title: "장면마다 보여 줄 것 고르기", you: true, statuses: ["scenario_approved", "scene_preparing", "scene_planning", "scene_plan_tim"] },
  { step: 3, title: "그림 만들고 사진 모으기", you: false, statuses: ["collecting_assets", "assets_ready"] },
  { step: 3, title: "영상 보고 [좋아요] 누르기", you: true, statuses: ["video_rendering", "video_failed", "video_tim_review", "video_customer_review", "video_comment", "video_approved"] },
  { step: 3, title: "YouTube에 올릴 것 고르기", you: true, statuses: ["youtube_preparing", "youtube_failed", "youtube_review"] },
  { step: 3, title: "완성", you: false, statuses: ["done"] },
];

/** Which part a story is in. */
export function partOf(status: string, hasTopic: boolean) {
  if (status === "telling" && !hasTopic) return 0;
  const i = PARTS.findIndex((p) => p.statuses.includes(status));
  return i >= 0 ? i : 0;
}

/** Statuses where we (the site or Tim) are working and the customer only waits. */
export const isWaiting = (status: string) => /(_making|polishing|fixing|hearing$|_generating|_revising|_preparing|_rendering|_tim_review|_revision_tim|_tim$|_failed|scenario_approved|collecting_assets|assets_ready)/.test(status);
