/**
 * When the Mac worker looks at the DB (Tim 2026-12-22: it asked every 2 seconds day and night, the DB never slept,
 * and the site stopped on its quota). Neon sleeps by itself after 5 quiet minutes, so:
 *   awake → every 2 s: just started, the bell rang (lib/bell), or there is work
 *   rest  → the DB is not touched at all
 *   sweep → one look: 12 minutes after the last work, for what comes due 5 or 10 minutes later (the copies of an erased
 *           story, the text about a redrawn picture), and once an hour for the rest (7 days, 24 hours …) and a lost ring
 *   slow  → no line to the bell: look every 30 s, nobody would wake us
 */
export const AWAKE_MS = 5 * 60_000; // longer than RING_GAP_MS (lib/bell): a ring held back finds the worker awake
export const LATER_MS = 12 * 60_000;
export const SWEEP_MS = 60 * 60_000;

export type Mode = "awake" | "slow" | "sweep" | "rest";

export function rhythm(start: number) {
  let until = start + AWAKE_MS;
  let later = start + LATER_MS;
  let lookedAt = start;
  const stay = (now: number) => {
    until = Math.max(until, now + AWAKE_MS);
    later = Math.max(now + LATER_MS, later === Infinity ? 0 : later);
  };
  return {
    ring: stay,
    busy: stay,
    /** The DB was looked at now. */
    looked: (now: number) => {
      lookedAt = now;
      if (now >= later) later = Infinity;
    },
    mode: (now: number, listening: boolean): Mode => (now < until ? "awake" : !listening ? "slow" : now >= later || now - lookedAt >= SWEEP_MS ? "sweep" : "rest"),
  };
}
