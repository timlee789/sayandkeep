export const STEPS = ["이야기", "글 다듬기", "그림", "영상"];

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

/** Design v4 (DEC-033~037): after the text, the customer picks the look and confirms once; then we make it. */
export const PARTS_V4: Part[] = [
  // Tim 2026-12-04: no separate topic page — one "이야기 말하기"; the AI names the topic
  { ...PARTS[1], look: "topic" },
  ...PARTS.slice(2, 4),
  // Tim 2026-12-04: the polished text comes at once and is edited by hand
  { ...PARTS[4], title: "AI가 다듬은 글 보고 고치기" },
  { step: 2, title: "영상 길이 정하기", you: true, statuses: ["scenario_length"], maybe: true },
  { step: 2, title: "그림체 고르기", you: true, statuses: ["look_style"], maybe: true },
  { step: 2, title: "사진 한 장 올리기", you: true, statuses: ["look_photo"] },
  { step: 2, title: "마지막 확인", you: true, statuses: ["look_confirm"] },
  // Tim 2026-12-04: the pictures are shown first (by text), then the video; it ends with a text and the files
  { step: 3, title: "장면 그림 그리기", you: false, statuses: ["scenario_generating", "scenario_tim_review", "scenario_failed", "scenario_approved", "scene_preparing", "collecting_assets"] },
  // DEC-038 ② 말하는 영상, and DEC-042 D2 ① 제가 다시 읽을게요: the customer reads the script in 30-second blocks
  { step: 3, title: "대본 읽어 녹음하기", you: true, statuses: ["reading"], maybe: true },
  // DEC-042 D2: the Mac worker cuts the readings (or the first recording) per scene
  { step: 3, title: "목소리 장면마다 나누기", you: false, statuses: ["voice_cutting"], maybe: true },
  { step: 3, title: "그림 보고 확인하기", you: true, statuses: ["pictures_review"] },
  {
    step: 3,
    title: "영상 엮기",
    you: false,
    statuses: ["assets_ready", "video_rendering", "video_failed", "video_tim_review", "video_comment", "youtube_preparing", "youtube_failed", "video_customer_review", "video_approved"],
  },
  { step: 3, title: "완성 · 받아 가기", you: true, statuses: ["delivered"] },
];
/** screen C (C4): no scene pictures — the pictures part prepares the video, the check is "사진 넣기" (photos are optional) */
const PHOTO_TITLES: Record<string, string> = { "장면 그림 그리기": "영상 준비하기", "그림 보고 확인하기": "사진 넣기" };
const PARTS_V4_PHOTOS: Part[] = PARTS_V4.map((p) => (PHOTO_TITLES[p.title] ? { ...p, title: PHOTO_TITLES[p.title] } : p));
export const partsFor = (making?: string, photos = false) => (making === "v4" ? (photos ? PARTS_V4_PHOTOS : PARTS_V4) : PARTS);

/** Which part a story is in. */
export function partOf(status: string, hasTopic: boolean, making?: string) {
  if (status === "telling" && !hasTopic && making !== "v4") return 0;
  const i = partsFor(making).findIndex((p) => p.statuses.includes(status));
  return i >= 0 ? i : 0;
}

/** Statuses where we (the site or Tim) are working and the customer only waits. */
export const isWaiting = (status: string) => /(_making|polishing|fixing|hearing$|_generating|_revising|_preparing|_rendering|_tim_review|_revision_tim|_tim$|_failed|scenario_approved|collecting_assets|assets_ready|voice_cutting|clips_looking|voice_typecast|clips_comment)/.test(status);

/** DEC-045 (Tim 2026-12-06): the 7-step screen. Steps 1~6 belong to one story; 7 영상 리스트 is the account's one list. */
export const STEPS7 = ["대본 작성", "대본 수정", "대본 녹음", "영상 준비", "장면 확인", "영상 확인", "내 영상"]; // A11 (Tim 2026-12-13): one name for the list
/** screen C (C4): 5 is "사진 넣기" instead of checking scene pictures */
export const STEPS7_PHOTOS = STEPS7.map((s, i) => (i === 4 ? "사진 넣기" : s));
export const steps7For = (photos: boolean, one = false, kind?: string | null, pilot = false) => {
  const names = photos ? STEPS7_PHOTOS : STEPS7;
  // Tim 2026-12-11: 4 영상 준비 is only the payment (그림 영상), or the face photo and the payment (말하는 영상)
  // A4·C6 (Tim 2026-12-13): a pilot customer pays nothing — "시작하기"; the photo there is the face photo
  const pay = pilot ? "시작하기" : "결제";
  return one ? names.map((s, i) => (i === 0 ? "이야기 넣기" : i === 3 ? (kind === "talking" ? `얼굴 사진·${pay}` : pay) : s)) : names;
};
/** Tim 2026-12-11 (lib/oneStep.ts): 2 대본 수정 · 3 대본 녹음 are not shown; everything before 4 영상 준비 is "이야기 넣기". */
export const hidden7 = (one: boolean, i: number) => one && (i === 1 || i === 2);
export const at7For = (one: boolean, at: number) => (one && at < 3 ? 0 : at);
/** The number on screen: 1~7, or 1~5 when 2 and 3 are hidden. */
export const num7 = (one: boolean, i: number) => (one && i >= 3 ? i - 1 : i + 1);

/**
 * Which of the 7 steps a story is in (0-based) and whether it is finished.
 * 3 대본 녹음 and 4 영상 준비 are both "look_confirm": until the reader is picked it is 3, then 4.
 * The customer's own reading ("reading") comes after the payment (scenes first), so it shows as 3 with 4 done.
 */
export function step7Of(status: string, readerPicked: boolean, one = false): { at: number; complete: boolean } {
  if (status === "telling") return { at: 0, complete: false };
  if (status.startsWith("look_")) return { at: readerPicked ? 3 : 2, complete: false };
  // C7 (Tim 2026-12-13): 이야기 넣기 stories read again only after the payment — it shows under 장면 확인, not back at 1
  if (status === "reading") return { at: one ? 4 : 2, complete: false };
  if (status === "delivered" || status === "done") return { at: 5, complete: true };
  if (/^(video_|youtube_)/.test(status)) return { at: 5, complete: false };
  if (/^(scenario_(generating|tim_review|failed|approved|customer_review|revising|revision_tim)|scene_|collecting_assets|voice_cutting|pictures_tim_review|pictures_review|assets_ready)/.test(status))
    return { at: 4, complete: false };
  return { at: 1, complete: false };
}
