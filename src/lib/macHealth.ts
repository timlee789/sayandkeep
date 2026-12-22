/**
 * Is the Mac worker there? It beats every ~10 s while it works, and rests without touching the DB when there is
 * nothing to do (lib/rhythm), so an old beat alone means nothing. It is stopped when it does not answer the bell,
 * or when even its hourly look did not come.
 */
export const MAC_DOWN_MIN = 10;
const ANSWER_MS = 60_000;
const HOURLY_MS = 75 * 60_000;

/** beat: the last sign of life. asked: when the site last rang for one. */
export function macHealth(beat: Date | null, asked: Date | null, now = new Date()): "ok" | "quiet" | "down" {
  if (!beat) return "down";
  const waiting = asked && asked > beat ? now.getTime() - asked.getTime() : 0;
  if (now.getTime() - beat.getTime() > HOURLY_MS || waiting >= MAC_DOWN_MIN * 60_000) return "down";
  return waiting >= ANSWER_MS ? "quiet" : "ok";
}

/** Should the site ring for a sign of life? Not while the worker is beating. */
export const beatIsOld = (beat: Date | null, now = new Date()) => !beat || now.getTime() - beat.getTime() > ANSWER_MS;
