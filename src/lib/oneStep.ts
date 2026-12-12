/**
 * Tim 2026-12-11 "이야기 넣기": a story started from the service menu (story · talk) has one step for the script.
 * Said by voice → the recording itself is the narration (self_original); written → the 성우 reads it (typecast).
 * No AI rewrite and no customer review of the text: 대본 수정 · 대본 녹음 are skipped (5 steps on screen).
 * Older stories (no service) keep the 7 steps.
 */
export const oneStep = (p: { steps7?: boolean | null; service?: string | null }) => Boolean(p.steps7 && (p.service === "story" || p.service === "talk"));

/** A one-step script is at most 10 minutes (the longest video), said or written. */
export const ONE_STEP_MAX_SEC = 600;

/** Tim 2026-12-11 (가): the customer picks only 남자 / 여자; these are the voices (lib/voices.ts). */
export const NARRATOR: Record<"m" | "f", string> = { m: "m01", f: "f01" };
