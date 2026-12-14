/**
 * 2절 올리기 한도 (DEC-050) — no server imports: the upload screen (browser) checks a file with these before it
 * goes up (D2, Tim 2026-12-13), and the server checks again (api/p/[token]/clip). common.ts re-exports them.
 */
export const CLIP_MAX_FILES = 150;
export const CLIP_MAX_BYTES = 4 * 1024 ** 3; // one file: 4 GB
export const CLIP_MAX_VIDEO_SEC = 60 * 60; // all videos together: 60 minutes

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

/** D2 (Tim 2026-12-13): the short reasons a file is not taken — the same words on the phone and from the server. */
export const REFUSE = {
  type: "mp4·mov 영상과 jpg·heic·png 사진만 받아요",
  empty: "빈 파일이에요",
  size: "파일 하나는 4GB까지예요",
  count: `파일은 ${CLIP_MAX_FILES}개까지예요`,
  long: `영상은 모두 합쳐 ${CLIP_MAX_VIDEO_SEC / 60}분까지예요`,
};
/** The reason this file cannot be taken (type, empty, size), or "" when it can. */
export function refuseReason(name: string, type: string, size: number): string {
  if (!clipMime(name, type)) return REFUSE.type;
  if (!(size > 0)) return REFUSE.empty;
  if (size > CLIP_MAX_BYTES) return REFUSE.size;
  return "";
}
