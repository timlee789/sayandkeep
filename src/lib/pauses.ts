import { execFile } from "node:child_process";
import { promisify } from "node:util";

/**
 * Where a recording is silent, from its real sound. Speech-to-text says a sentence starts up to 0.4 s later than it does
 * (Tim 2026-12-16, story C06: the first sound of 4 of 12 scenes was cut off), so the cuts go into the pause itself.
 */
const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const RATE = 8000;
/** one level every STEP seconds */
export const STEP = 0.02;

/** The loudness of a recording, dB, one value for every STEP seconds. */
export async function loudness(file: string): Promise<number[]> {
  const { stdout } = await run(FFMPEG, ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", String(RATE), "-f", "s16le", "-"], { encoding: "buffer", maxBuffer: 1 << 29 });
  const n = Math.round(RATE * STEP);
  const out: number[] = [];
  for (let i = 0; (i + n) * 2 <= stdout.length; i += n) {
    let sum = 0;
    for (let k = i; k < i + n; k++) sum += stdout.readInt16LE(k * 2) ** 2;
    out.push(20 * Math.log10(Math.sqrt(sum / n) / 32768 + 1e-9));
  }
  return out;
}

const SILENT = -60;
/** Below this it is a pause: well under the voice, a little over the room's own noise. Null: there is no voice. */
function floorOf(levels: number[]) {
  const s = [...levels].sort((a, b) => a - b);
  const voice = s[Math.floor(s.length * 0.95)] ?? -180;
  const room = s[Math.floor(s.length * 0.1)] ?? -180;
  return voice < SILENT ? null : Math.max(voice - 32, Math.min(room + 6, voice - 18));
}

type Pause = { s: number; e: number };
/** Sound shorter than this inside a pause is a click, and a dip shorter than MIN_PAUSE is part of a word. */
const CLICK = 2;
const MIN_PAUSE = 0.1;
function pausesOf(levels: number[]): Pause[] {
  const floor = floorOf(levels);
  if (floor === null) return [];
  const loud = levels.map((x) => x > floor);
  for (let i = 0; i < loud.length; ) {
    let j = i;
    while (j < loud.length && loud[j] === loud[i]) j++;
    if (loud[i] && j - i <= CLICK) loud.fill(false, i, j);
    i = j;
  }
  const out: Pause[] = [];
  for (let i = 0; i < loud.length; ) {
    let j = i;
    while (j < loud.length && loud[j] === loud[i]) j++;
    if (!loud[i] && (j - i) * STEP >= MIN_PAUSE - 1e-9) out.push({ s: i * STEP, e: j * STEP });
    i = j;
  }
  return out;
}

/** Room left before the first sound and after the last one. */
const BEFORE = 0.12;
const AFTER = 0.25;

/** The pause meant by a border that speech-to-text put at t: it comes late more than early. A long pause wins over a short one. */
function pauseAt(levels: number[], t: number): Pause | null {
  let best: Pause | null = null;
  let cost = Infinity;
  for (const p of pausesOf(levels)) {
    if (p.e < t - 0.5 || p.s > t + 0.2) continue;
    const c = Math.max(0, p.s - t, t - p.e) - 0.3 * Math.min(1, p.e - p.s);
    if (c < cost) [best, cost] = [p, c];
  }
  return best;
}
const middle = (p: Pause) => (p.s + p.e) / 2;

/** Where to start a piece whose first word is said to start at t. Null: no pause there. */
export function snapStart(levels: number[], t: number) {
  const p = pauseAt(levels, t);
  return p && Math.max(p.e - BEFORE, middle(p));
}
/** Where to end a piece whose last word is said to end at t. Null: no pause there. */
export function snapEnd(levels: number[], t: number) {
  const p = pauseAt(levels, t);
  return p && Math.min(p.s + AFTER, middle(p));
}
/** One cut between two pieces that follow each other. Null: no pause there. */
export function snapCut(levels: number[], t: number) {
  const p = pauseAt(levels, t);
  return p && middle(p);
}

/** From the first sound to the last one, with a little room. Null: nothing is heard. */
export function speechEdges(levels: number[]): { start: number; end: number } | null {
  if (floorOf(levels) === null) return null;
  const total = levels.length * STEP;
  const ps = pausesOf(levels);
  const first = ps[0]?.s === 0 ? ps[0].e : 0;
  const last = ps.length && Math.abs(ps[ps.length - 1].e - total) < 1e-6 ? ps[ps.length - 1].s : total;
  return last <= first ? null : { start: Math.max(0, first - BEFORE), end: Math.min(total, last + AFTER) };
}
