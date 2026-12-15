import { db } from "./db";

/**
 * DEC-042 D2 (설계 1-2, 2-3): who reads the story in the video. The customer picks it on the last check (A7).
 *   typecast      — a narrator (Tim makes it with Typecast). ①'s default.
 *   self_read     — the customer reads the script again, in 30-second blocks.
 *   self_original — the customer's first recording, cut per scene. Only when the text is 말씀 그대로
 *                   (textMode own) and the story was spoken; ②'s default then.
 * Older projects have "self" (= the customer reads) or "mix".
 */
export type Reader = "typecast" | "self_read" | "self_original";
export const READERS: Reader[] = ["typecast", "self_read", "self_original"];
export const isReader = (v: unknown): v is Reader => typeof v === "string" && (READERS as string[]).includes(v);

/** The customer's own voice is in the video (they read it, or their first recording is used). */
export const customerVoice = (v: string | null | undefined) => v === "self" || v === "self_read" || v === "self_original";

/** 처음 녹음 그대로 is possible: the text is the customer's own words and they spoke (not typed) the story. */
export async function ownVoicePossible(project: { id: string; textMode: string | null; keepFromId?: string | null }) {
  if (project.textMode !== "own") return false;
  // a video copy of a kept part (keep/toVideo.ts): not when the customer fixed the kept text — other stories as before
  if (project.keepFromId && !(await (await import("./keep/toVideo")).ownVoiceAllowed(project.id))) return false;
  return (await db.telling.count({ where: { projectId: project.id, audioPath: { not: null } } })) > 0;
}

/** What A7 shows as chosen: the customer's pick, or the default (① narrator; ② first recording if possible, else reading). */
export function readerOf(project: { videoKind: string | null; narrationVoice: string | null }, possible: boolean): Reader {
  const v = project.narrationVoice;
  const talking = project.videoKind === "talking";
  if (v === "self_original" && possible) return "self_original";
  if (v === "self_read") return "self_read";
  // Tim 2026-12-06: 내가 들어가는 영상 may keep the 성우 picked at 3 대본 녹음 (7-step stories)
  if (v === "typecast") return "typecast";
  if (talking) return possible ? "self_original" : "self_read";
  return "typecast";
}

/** About how many 30-second blocks the customer reads for a text of `sec` seconds, and how many minutes it takes (설계 1-2 문구). */
export function readingSize(sec: number) {
  const blocks = Math.max(1, Math.ceil(sec / 30));
  return { blocks, minutes: Math.ceil((blocks * 1.6) / 5) * 5 };
}

/**
 * Who may read the script, by service (A7 누가 읽어 드릴까요?). The first is the default.
 * - 2 내가 말하는 영상 (service "talk"): the customer's own voice only — as said, or read again.
 * - 말하는 영상 begun before the 7 steps: no 성우 either; nothing to choose without a usable recording.
 * - everything else (이야기 그림 영상, and 말하는 영상 in 7 steps): 성우 first, then the customer's voice.
 * possible: the customer's recording can be used as it is (ownVoicePossible).
 */
export function readerOptions(p: { service: string | null; videoKind: string | null; steps7: boolean | null }, possible: boolean): Reader[] {
  const own: Reader[] = possible ? ["self_original", "self_read"] : ["self_read"];
  if (p.service === "talk") return own;
  if (p.videoKind === "talking" && !p.steps7) return possible ? ["self_original", "self_read"] : [];
  return ["typecast", ...own];
}
