/**
 * 이야기 그림 영상: how long a scene lasts, how its picture moves, and its captions.
 * Tim 2026-12-16 (story C06): the pictures looked frozen, the cuts waited 2–5 s in silence, the end of long captions was missing.
 */

/** The scene goes on this long around the voice (the voice keeps a little room of its own, pauses.ts): about half a second between two voices. */
export const VOICE_GAP_SEC = 0.15;
const MIN_SEC = 2.5;

/** With a voice: as long as the voice. The planned length only counts where nobody speaks, and there it is kept short. */
export function sceneSeconds(a: { planned: number; voice: number; card?: boolean }) {
  if (a.voice > 0) return Math.max(MIN_SEC, a.voice + VOICE_GAP_SEC);
  return Math.max(MIN_SEC, Math.min(a.planned, a.card ? 3 : 5));
}

/** A picture shown longer than this moves there and back (one long move would be too slow to see). */
const LONG_SEC = 9;

/**
 * How picture number i moves: in, to the right, out, to the left — in turn, to the very end of the scene.
 * z = zoom, x and y = where the frame stands in the room the zoom leaves (0 left/top … 1 right/bottom), as
 * expressions of p (0 → 1 over the scene). y stays high: heads are near the top, the caption is at the bottom.
 */
export function motion(i: number, sec: number): { z: string; x: string; y: string } {
  const long = sec > LONG_SEC;
  const zoom = Math.min(0.22, 0.035 * sec).toFixed(3);
  const there = long ? "sin(PI*p)" : "p";
  const y = "0.3";
  switch (i % 4) {
    case 0:
      return { z: `1+${zoom}*${there}`, x: long ? "0.1+0.8*p" : "0.5", y };
    case 1:
      return { z: long ? `1.14+0.08*${there}` : "1.15", x: long ? "p" : "0.1+0.8*p", y };
    case 2:
      return { z: `1+${zoom}*(1-${there})`, x: long ? "0.9-0.8*p" : "0.5", y };
    default:
      return { z: long ? `1.14+0.08*${there}` : "1.15", x: long ? "1-p" : "0.9-0.8*p", y };
  }
}

/** The same as an ffmpeg zoompan (the input picture is already cut to the frame's shape). */
export function zoompan(i: number, sec: number, frames: number, w: number, h: number, fps: number) {
  const m = motion(i, sec);
  const e = (x: string) => x.replace(/\bp\b/g, `(on/${Math.max(1, frames - 1)})`);
  return `zoompan=z='${e(m.z)}':d=${frames}:x='(iw-iw/zoom)*(${e(m.x)})':y='(ih-ih/zoom)*(${e(m.y)})':s=${w}x${h}:fps=${fps}`;
}

const LINE = 26;
const LINES = 2;

/** Lines of at most n letters, at spaces; a word longer than a line is cut. */
function wrap(text: string, n: number) {
  const words = text.split(/\s+/).filter(Boolean).flatMap((w) => w.match(new RegExp(`.{1,${n}}`, "gu")) ?? []);
  const lines: string[] = [];
  for (const w of words) {
    const last = lines[lines.length - 1];
    if (last !== undefined && `${last} ${w}`.length <= n) lines[lines.length - 1] = `${last} ${w}`;
    else lines.push(w);
  }
  return lines;
}

/** The scene's words as captions of at most two lines, one after another over `sec`, by their length. No word is left out. */
export function captionScreens(text: string, sec: number): { lines: string[]; from: number; to: number }[] {
  const screens: string[][] = [];
  let cur = "";
  const put = () => {
    const lines = wrap(cur, LINE);
    for (let i = 0; i < lines.length; i += LINES) screens.push(lines.slice(i, i + LINES));
    cur = "";
  };
  for (const part of text.split(/(?<=[.!?…。])\s+/).map((x) => x.trim()).filter(Boolean)) {
    if (cur && wrap(`${cur} ${part}`, LINE).length > LINES) put();
    cur = cur ? `${cur} ${part}` : part;
  }
  if (cur) put();
  const size = screens.map((s) => s.join("").replace(/\s/g, "").length);
  const sum = size.reduce((a, b) => a + b, 0);
  let n = 0;
  const when = (k: number) => Math.round(((sec * k) / sum) * 100) / 100;
  return screens.map((lines, k) => ({ lines, from: when(n), to: when((n += size[k])) }));
}
