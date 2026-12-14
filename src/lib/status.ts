import { PICTURE_HOURS } from "./hours";

/** Where a project is, in Tim's words, and who has to act next. */
export const STATUS: Record<string, { label: string; next: "customer" | "tim" | "wait" }> = {
  telling: { label: "이야기하는 중", next: "customer" },
  scope_review: { label: "범위 확인 중", next: "customer" },
  plan_pending: { label: "기획서 만들 차례", next: "wait" },
  plan_generating: { label: "기획서 만드는 중", next: "wait" },
  plan_tim_review: { label: "기획서 Tim 확인 대기", next: "tim" },
  plan_customer_review: { label: "고객이 기획서 보는 중", next: "customer" },
  collecting: { label: "이야기 더 모으는 중", next: "customer" },
  checking: { label: "빠진 것 살펴보는 중", next: "wait" },
  followup: { label: "고객이 보완 요청에 답하는 중", next: "customer" },
  check_failed: { label: "점검 실패 (Tim 확인)", next: "tim" },
  draft_pending: { label: "초안 쓸 차례", next: "tim" },
  draft_generating: { label: "초안 쓰는 중", next: "wait" },
  draft_tim_review: { label: "초안 Tim 확인 대기", next: "tim" },
  draft_failed: { label: "초안 쓰기 실패 (Tim 확인)", next: "tim" },
  draft_customer_review: { label: "고객이 초안 읽는 중", next: "customer" },
  revising: { label: "고객 의견으로 고치는 중", next: "wait" },
  revision_tim: { label: "고객 의견 Tim 확인 대기", next: "tim" },
  approved: { label: "이야기 글 확정 (책만이면 끝)", next: "wait" },
  scenario_generating: { label: "시나리오 만드는 중", next: "wait" },
  scenario_tim_review: { label: "시나리오 Tim 확인 대기", next: "tim" },
  scenario_failed: { label: "시나리오 만들기 실패 (Tim 확인)", next: "tim" },
  scenario_customer_review: { label: "고객이 시나리오 보는 중", next: "customer" },
  scenario_revising: { label: "시나리오 고치는 중", next: "wait" },
  scenario_revision_tim: { label: "시나리오 의견 Tim 확인 대기", next: "tim" },
  scenario_approved: { label: "시나리오 확정", next: "tim" },
  scene_preparing: { label: "장면별 제안 만드는 중", next: "wait" },
  scene_planning: { label: "고객이 장면마다 방법 고르는 중", next: "customer" },
  scene_plan_tim: { label: "장면 계획 Tim 확인·결제 대기", next: "tim" },
  collecting_assets: { label: "자료 모으는 중", next: "customer" },
  voice_cutting: { label: "목소리를 장면마다 나누는 중 (Mac 일꾼)", next: "wait" },
  assets_ready: { label: "제작 준비 완료", next: "tim" },
  video_rendering: { label: "AI가 영상 편집 중", next: "wait" },
  video_failed: { label: "영상 편집 실패 (Tim 확인)", next: "tim" },
  video_tim_review: { label: "영상 Tim 확인 대기", next: "tim" },
  video_customer_review: { label: "고객이 영상 보는 중", next: "customer" },
  video_comment: { label: "영상에 고객 의견 (Tim 확인)", next: "tim" },
  video_approved: { label: "영상 승인 완료", next: "wait" },
  pictures_tim_review: { label: "장면 그림 Tim 확인 대기 (다시 그릴 것 고르고 고객에게 보내기)", next: "tim" },
  pictures_review: { label: `고객이 장면 그림 보는 중 (${PICTURE_HOURS}시간)`, next: "customer" },
  delivered: { label: "완성 · 문자로 보냄", next: "wait" },
  kept: { label: "간직함", next: "wait" },
  // Customer UI v9 (design v9)
  hearing: { label: "받아쓰기·안 들린 곳 찾는 중", next: "wait" },
  hearing_failed: { label: "받아쓰기 실패 (Tim 확인)", next: "tim" },
  unclear: { label: "고객이 안 들린 곳 확인 중", next: "customer" },
  own_making: { label: "말씀 그대로 글 만드는 중", next: "wait" },
  own_review: { label: "고객이 말씀 글 보고 다듬을지 고르는 중", next: "customer" },
  polishing: { label: "AI가 글 다듬는 중", next: "wait" },
  fixing: { label: "고객 의견으로 고칠 곳 찾는 중", next: "wait" },
  fix_review: { label: "고객이 고칠 곳 하나씩 확인 중", next: "customer" },
  scenario_length: { label: "글이 결제한 길이보다 김 — 고객이 고르는 중 (차액·두 편·줄이기)", next: "customer" },
  youtube_preparing: { label: "YouTube 제목·설명·썸네일 만드는 중", next: "wait" },
  youtube_review: { label: "고객이 YouTube 올릴 것 보는 중", next: "customer" },
  youtube_failed: { label: "YouTube 준비 실패 (Tim 확인)", next: "tim" },
  done: { label: "완성 (YouTube 올릴 것 승인)", next: "tim" },
  // design v4 (DEC-034~037)
  look_style: { label: "고객이 그림체 고르는 중", next: "customer" },
  look_photo: { label: "고객이 주인공 사진 올리는 중", next: "customer" },
  look_confirm: { label: "고객이 마지막 확인 중", next: "customer" },
  // DEC-038/039
  reading: { label: "고객이 대본을 30초씩 읽어 녹음하는 중", next: "customer" }, // ②, and ① 제가 다시 읽을게요 (DEC-042 D2)
  canceled: { label: "취소 · 전액 환불", next: "wait" },
  // DEC-050 ③ 영상 편집
  clips_upload: { label: "고객이 영상 올리는 중", next: "customer" },
  clips_questions: { label: "고객이 물음에 답하는 중", next: "customer" },
  clips_looking: { label: "영상 보는 중 (AI)", next: "wait" },
  edit_making: { label: "편집본 만드는 중", next: "wait" },
  edit_review: { label: "고객이 편집본 보는 중 (48시간)", next: "customer" },
  voice_pick: { label: "고객이 목소리 고르는 중", next: "customer" },
  voice_script: { label: "고객이 목소리 글 보는 중", next: "customer" },
  voice_reading: { label: "고객이 장마다 녹음하는 중", next: "customer" },
  voice_typecast: { label: "성우 내레이션 만들 차례 (Tim)", next: "tim" },
  final_making: { label: "완성본 만드는 중", next: "wait" },
  clips_final_review: { label: "고객이 완성본 보는 중", next: "customer" },
  clips_comment: { label: "고객 말씀 확인 (Tim)", next: "tim" },
  clips_failed: { label: "영상 편집 실패 (Tim 확인)", next: "tim" },
};

export const statusLabel = (s: string) => STATUS[s]?.label ?? s;

/** Which of the 4 steps a status belongs to (이야기 / 글 다듬기 / 그림 / 영상). */
export function stepOf(status: string, hasTopic: boolean, making?: string) {
  if (status === "telling") return 0;
  if (status.startsWith("look_")) return 2;
  if (status === "reading" || status === "voice_cutting" || status === "pictures_review" || status === "delivered") return 3;
  if (making === "v4" && /^(scenario_(generating|tim_review|failed|approved)|scene_)/.test(status)) return 3;
  if (/^(scenario_|scene_)/.test(status)) return 2;
  if (/^(collecting_assets|assets_ready|video_|youtube_|done)/.test(status)) return 3;
  return hasTopic ? 1 : 0;
}
