import { serviceOf } from "@/lib/services";
import type { VideoChoice } from "./toVideo";

/**
 * Tim 2026-12-14: the picture video and the talking video are made from a kept story. Which of the two a link or a
 * remembered choice means (?service=story|talk, or the old ?kind=pictures|talking without a service), or null for
 * everything else (clips, the plain wish cookie "1", nothing).
 */
export function asVideoChoice(service: unknown, kind?: unknown): VideoChoice | null {
  const s = serviceOf(service);
  if (s) return s.id === "story" || s.id === "talk" ? s.id : null;
  return kind === "pictures" ? "story" : kind === "talking" ? "talk" : null;
}

/** Those two open the list of kept stories (/video, Tim 2026-12-15); everything else (clips …) is chosen as before. */
export const startsWithKeep = (service: string | null, kind: string | null): boolean => asVideoChoice(service, kind) !== null;
