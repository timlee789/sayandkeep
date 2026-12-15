import { keepList } from "./access";
import { KEPT } from "./rules";
import { fitsVideo, type VideoChoice } from "./toVideo";

/** The page where the customer picks the story for a video (Tim 2026-12-15: the video first, then the story). */
export const videoPath = (service: VideoChoice): string => `/video?service=${service}`;

/** One kept part that can become a video. `part`: 1, 2 or 3, only when its title has more than one part. */
export type PickItem = { id: string; title: string; part: number | null; keptAt: Date | null; seconds: number };

/**
 * The account's kept parts a video can be made from, newest first: the same answer as keepVideoState for each part, but
 * read at once (keepList is one query for the whole shelf and leaves out removed and erased parts).
 */
export async function pickList(accountId: string): Promise<PickItem[]> {
  const all = await keepList(accountId, { forFamily: false });
  // parts are counted as the shelf does: the one still being told is a part of its title too
  const parts = new Map<string, number>();
  for (const x of all) parts.set(x.rootId, (parts.get(x.rootId) ?? 0) + 1);
  return all
    .filter((x) => x.status === KEPT && x.hasText && fitsVideo(x.seconds, x.paragraphs))
    .map((x) => ({ id: x.id, title: x.title, part: parts.get(x.rootId)! > 1 ? x.part : null, keptAt: x.keptAt, seconds: x.seconds }));
}
