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
  approved: { label: "고객 승인 완료", next: "wait" },
};

export const statusLabel = (s: string) => STATUS[s]?.label ?? s;
