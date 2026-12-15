import { serviceOf } from "@/lib/services";

/**
 * Tim 2026-12-14: the picture video and the talking video start from a kept story now. The old links
 * (/api/choose?service=story|talk, or ?kind=pictures|talking without a service) go to the keep start.
 * Everything else (clips …) is chosen as before.
 */
export function startsWithKeep(service: string | null, kind: string | null): boolean {
  const s = serviceOf(service);
  if (s) return s.id === "story" || s.id === "talk";
  return kind === "pictures" || kind === "talking";
}
