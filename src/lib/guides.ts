/**
 * [도움] → [사용법 영상 보기] (Tim 2026-12-21): six short videos, 조이's voice over the real screens.
 * Files in public/samples/guide (public/samples is open without the pilot cookie), 1080×1440: made upright for a phone.
 * Masters and the tools on the Work drive in 10_Projects/5_SayAndKeep/Guide_Video. A new version gets a new file name.
 * To make again: when the pilot ends ("무료", "시범" are on the screens) and when a screen they show changes.
 */
export const GUIDES = [
  { n: 1, name: "SayAndKeep은 무엇인가요", sec: 92 },
  { n: 2, name: "이야기 저장하기", sec: 134 },
  { n: 3, name: "이야기 그림 영상", sec: 144 },
  { n: 4, name: "내가 말하는 영상", sec: 137 },
  { n: 5, name: "영상·사진 편집", sec: 177 },
  { n: 6, name: "내 영상", sec: 104 },
] as const;

export type Guide = (typeof GUIDES)[number];
export const guideFile = (n: number, ext: "mp4" | "jpg") => `/samples/guide/guide-${n}-v1.${ext}`;
/** "2분 14초" */
export const guideTime = (sec: number) => `${Math.floor(sec / 60)}분${sec % 60 ? ` ${sec % 60}초` : ""}`;
