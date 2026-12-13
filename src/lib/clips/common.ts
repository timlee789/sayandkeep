import { db } from "../db";
import { FIX_CENTS, FREE_FIXES } from "../extras";

/**
 * DEC-050 ③ 영상 편집 (videoKind "clips") — 설계 v2 (2026-12-09), built after V0 (T48) and T49.
 * The customer uploads their own clips and photos, answers a few questions and pays; the Mac worker looks at
 * every clip, Claude picks and trims, code puts the shots in SHOOTING-TIME order, and a draft (no voice) is shown.
 * After the edit is approved (or 48 h) the video is finished with music only (DEC-052); only if the customer then asks
 * for a voice (their own or a narrator) is it added per chapter and the video made again.
 *
 * Statuses (설계 11절):
 *   clips_upload → clips_questions → (결제) → clips_looking → edit_making → edit_review (48 h)
 *   → final_making (music only) → clips_final_review → delivered
 *   clips_final_review [목소리 넣기] → voice_pick → voice_script → voice_reading | voice_typecast → final_making → …
 *   Failures: clips_failed (Tim looks).
 */
export const CLIP_STATUSES = [
  "clips_upload",
  "clips_questions",
  "clips_looking",
  "edit_making",
  "edit_review",
  "voice_pick",
  "voice_script",
  "voice_reading",
  "voice_typecast",
  "final_making",
  "clips_final_review",
  "clips_failed",
] as const;
/** We work, the customer waits (the page refreshes itself). */
export const CLIP_WAIT = new Set(["clips_looking", "edit_making", "voice_typecast", "final_making", "clips_failed"]);

// --- 2절 올리기 한도 (DEC-050) ------------------------------------------------------------------
export const CLIP_MAX_FILES = 150;
export const CLIP_MAX_BYTES = 4 * 1024 ** 3; // one file: 4 GB
export const CLIP_MAX_VIDEO_SEC = 60 * 60; // all videos together: 60 minutes
export const CLIP_PART_BYTES = 8 * 1024 * 1024; // one piece of a resumable upload
export const CLIP_KEEP_DAYS = 30; // the originals are deleted 30 days after the video is delivered
export const CLIP_WARN_DAYS = 7; // a text 7 days before
export const EDIT_HOURS = 48; // 6절: the edit check, then it is approved by itself
export const FREE_EDIT_FIXES = FREE_FIXES; // DEC-043 way: 2 free re-made drafts, then $1 each (Tim 2026-12-12: the one rule)
export const EDIT_FIX_CENTS = FIX_CENTS;

export const VIDEO_MIME = ["video/mp4", "video/quicktime"];
export const PHOTO_MIME = ["image/jpeg", "image/png", "image/heic", "image/webp"];
/** The type from the file name when the phone does not say (HEIC often comes with an empty type). */
export function clipMime(name: string, type: string): string | null {
  const t = (type || "").split(";")[0].toLowerCase();
  if (VIDEO_MIME.includes(t) || PHOTO_MIME.includes(t)) return t;
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return ({ mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", heif: "image/heic", webp: "image/webp" } as Record<string, string>)[ext] ?? null;
}
export const kindOfMime = (mime: string) => (mime.startsWith("video/") ? "video" : "photo");

// --- 3절 몇 가지 물음 -----------------------------------------------------------------------------
export type Mood = "calm" | "bright" | "film";
export const MOODS: { k: Mood; name: string }[] = [
  { k: "calm", name: "잔잔하게" },
  { k: "bright", name: "밝고 신나게" },
  { k: "film", name: "영화처럼" },
];
export const WHO = ["가족", "부부", "친구", "혼자"] as const;
export type ClipAsk = {
  where: string; // 어디를 다녀오셨어요?
  who: string; // 가족 · 부부 · 친구 · 혼자
  whoNote?: string;
  lengthSec: number; // DEC-054: the AI's length (from the videos left to us) + the customer's parts, at most 20 min; before DEC-054 the customer's pick
  mood: Mood;
  must?: string; // 꼭 넣을 장면
  avoid?: string; // 빼 줄 것
  order: "time" | "customer";
  orderNote?: string; // 5-1: what to put in another order
  faces?: string; // 6: someone who should not be shown big (words; a photo is not asked in V1)
  name?: string; // the family name for the ending card ("김○○ 가족"), optional
  tz?: string; // the customer's time zone (from the browser), for the file-name times
};
export const asAsk = (x: unknown): ClipAsk | null => (x && typeof x === "object" && "where" in (x as object) ? (x as ClipAsk) : null);
export const moodName = (m?: string) => MOODS.find((x) => x.k === m)?.name ?? "잔잔하게";

/** "올리신 영상이 40분이라 5분을 추천해요" */
export function recommendLength(videoSec: number) {
  if (videoSec <= 15 * 60) return 180;
  if (videoSec <= 45 * 60) return 300;
  return 600;
}

// --- 5절 편집표 -------------------------------------------------------------------------------------
export type Shot = {
  id: string; // stable within the plan ("s12"), for the edit check screen
  clip: string; // Clip.id
  in: number;
  out: number;
  sound: "original" | "music";
  why?: string;
  at: string; // shooting time of the shot's start (ISO) — the order
  photo?: boolean;
  /** RULES v1: from the look (rules.ts) */
  kind?: import("./rules").Kind;
  score?: number;
  day?: number;
  heart?: boolean; // DEC-053: the customer's ❤ — never dropped by the rules or by Claude
};
export type Chapter = {
  label: string;
  shots: Shot[];
  spare: Shot[];
  /** 8절: the voice of this chapter (after the edit is approved) */
  voice?: { text: string; on: boolean; read?: string /* ScriptRead id or typecast key */; sec?: number };
};
export type Plan = {
  title: string;
  chapters: Chapter[];
  order: "time" | "customer";
  orderNote?: string;
  mood: Mood;
  totalSec: number;
  notes?: string;
  /** RULES v1 2-5: the customer's length is a maximum; short = good material ran out first */
  maxSec?: number;
  short?: boolean;
  /** RULES v1 6절: how the plan stands by the rules (admin), and what still broke them after the re-ask */
  stats?: import("./rules").Stats;
  breaks?: string[];
  /** DEC-052: no voice unless the customer adds one after seeing the music-only video */
  voice?: "none" | "self" | "typecast";
  subtitles?: boolean;
};

export const shotSec = (s: Shot) => Math.max(0, s.out - s.in);
export const chapterSec = (c: Chapter) => c.shots.reduce((n, s) => n + shotSec(s), 0);
export const planSec = (p: Plan) => p.chapters.reduce((n, c) => n + chapterSec(c), 0);
/** 8-1: the seconds of a chapter where a voice may go (the "music" shots: no one is talking there). */
export const voiceRoomSec = (c: Chapter) => c.shots.filter((s) => s.sound === "music").reduce((n, s) => n + shotSec(s), 0);
/** Korean read aloud: about 4.5 syllables a second (8-1). */
export const readSecOf = (text: string) => Math.round((text.replace(/\s/g, "").length / 4.5) * 10) / 10;

/** DEC-050: shots in a chapter are always in shooting-time order; chapters too, unless the customer asked otherwise. */
export function timeOrder(plan: Plan): Plan {
  const byAt = (a: Shot, b: Shot) => a.at.localeCompare(b.at);
  const chapters = plan.chapters.map((c) => ({ ...c, shots: [...c.shots].sort(byAt) }));
  if (plan.order !== "customer") chapters.sort((a, b) => (a.shots[0]?.at ?? "").localeCompare(b.shots[0]?.at ?? ""));
  const out = { ...plan, chapters };
  out.totalSec = Math.round(planSec(out) * 10) / 10;
  return out;
}

export async function latestPlan(projectId: string) {
  return db.editPlan.findFirst({ where: { projectId, status: { not: "replaced" } }, orderBy: { version: "desc" } });
}
export const planOf = (row: { json: unknown } | null) => (row ? (row.json as Plan) : null);

/** The steps on the 7-row screen for ③ (DEC-045 frame, own names). */
export const STEPS7_CLIPS = ["영상 올리기", "몇 가지 물음", "편집 만들기", "편집 확인", "영상 완성", "영상 확인", "영상 리스트"];
export function step7OfClips(status: string): { at: number; complete: boolean } {
  if (status === "clips_upload") return { at: 0, complete: false };
  if (status === "clips_questions") return { at: 1, complete: false };
  if (status === "clips_looking" || status === "edit_making") return { at: 2, complete: false };
  if (status === "edit_review") return { at: 3, complete: false };
  if (status === "final_making" || status === "clips_failed") return { at: 4, complete: false };
  if (status === "delivered" || status === "done") return { at: 5, complete: true };
  return { at: 5, complete: false }; // clips_final_review and the voice steps the customer chose there (DEC-052)
}

export const isClips = (p: { videoKind: string | null }) => p.videoKind === "clips";
