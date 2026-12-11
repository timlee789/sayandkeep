// DEC-050 ③ 영상 편집: our own background music (procedural, made here — no copyright issues).
// From T49 make_music.mjs (calm, D major 70 BPM). Three moods for 몇 가지 물음 "어떤 느낌으로?":
//   calm (잔잔하게) · bright (밝고 신나게) · film (영화처럼). Raw WAV; ffmpeg adds room echo, loudness and makes the mp3:
//   node scripts/make-music.mjs calm /tmp/calm.wav 180 && ffmpeg -i /tmp/calm.wav -af "aecho=0.8:0.7:60|120:0.25|0.15,loudnorm=I=-20" -b:a 128k assets/music/calm.mp3
import fs from "node:fs";

const MOOD = process.argv[2] || "calm";
const SR = 48000, OUT = process.argv[3], DUR = Number(process.argv[4] || 180);
const MOODS = { calm: { bpm: 70, shift: 0, seed: 11, arpGain: 1, bassGain: 1 }, bright: { bpm: 96, shift: 5, seed: 23, arpGain: 1.15, bassGain: 1.2 }, film: { bpm: 58, shift: -2, seed: 37, arpGain: 0.8, bassGain: 1.3 } };
const M = MOODS[MOOD] ?? MOODS.calm;
const N = Math.floor(SR * DUR), L = new Float32Array(N), R = new Float32Array(N);
const BPM = M.bpm, beat = 60 / BPM, bar = beat * 4;
const hz = (m) => 440 * 2 ** ((m + M.shift - 69) / 12);
let seed = M.seed;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function add(t0, len, fn, gain, pan) {
  const i0 = Math.floor(t0 * SR), n = Math.floor(len * SR);
  const gl = gain * Math.cos((pan + 1) * Math.PI / 4), gr = gain * Math.sin((pan + 1) * Math.PI / 4);
  for (let k = 0; k < n && i0 + k < N; k++) { const v = fn(k / SR); L[i0 + k] += v * gl; R[i0 + k] += v * gr; }
}
const piano = (m, decay) => { const f = hz(m); return (t) => {
  let s = 0; for (let p = 1; p <= 6; p++) s += Math.sin(2 * Math.PI * f * p * t) * 0.55 ** p;
  return s * Math.min(1, t / 0.004) * Math.exp(-t / decay); }; };
const pad = (ms, len) => (t) => {
  let s = 0; for (const m of ms) { const f = hz(m); s += Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * f * 1.003 * t); }
  const a = Math.min(1, t / 1.4), r = Math.min(1, (len - t) / 1.2);
  return s / ms.length * a * Math.max(0, r); };
const bass = (m, len) => { const f = hz(m); return (t) => Math.sin(2 * Math.PI * f * t) * Math.min(1, t / 0.03) * Math.exp(-t / 1.8) * Math.max(0, Math.min(1, (len - t) / 0.1)); };

// chords as MIDI: root(bass), pad notes, arp notes
const D = [38, [62, 66, 69], [62, 66, 69, 74, 78]], A = [45, [61, 64, 69], [61, 64, 69, 73, 76]];
const Bm = [47, [62, 66, 71], [59, 62, 66, 71, 74]], G = [43, [62, 67, 71], [59, 62, 67, 71, 74]];
const Em = [40, [64, 67, 71], [59, 64, 67, 71, 76]];
const prog = MOOD === "film" ? [Bm, G, D, A, Bm, G, Em, A, G, D, A, Bm, Em, G, A, A] : [D, A, Bm, G, D, A, G, A, Bm, G, D, A, Em, G, A, A];
const patterns = [[0, 1, 2, 3, 2, 1, 2, 3], [0, 2, 1, 3, 2, 4, 3, 2], [0, 1, 2, 4, 3, 2, 1, 2]];

const bars = Math.ceil(DUR / bar);
for (let b = 0; b < bars; b++) {
  const [root, padNotes, arp] = prog[b % prog.length], t0 = b * bar;
  const section = Math.floor(b / 16);            // 0: pad+arp, 1+: add bass, gentle variations
  add(t0, bar + 1.2, pad(padNotes, bar + 1.2), 0.10, 0);
  if (section >= 1 || b % 16 >= 8) { add(t0, bar, bass(root, bar), 0.20 * M.bassGain, 0); add(t0 + 2 * beat, 2 * beat, bass(root + 12, 2 * beat), 0.08, 0); }
  const pat = patterns[section % patterns.length];
  const quiet = b < 2 || b >= bars - 2;          // softer at both ends
  for (let k = 0; k < 8; k++) {
    if (quiet && k % 2) continue;
    const m = arp[pat[k]], vel = (0.10 + 0.04 * rnd() - (k % 2 ? 0.025 : 0)) * M.arpGain;
    add(t0 + k * beat / 2 + 0.004 * rnd(), 2.6, piano(m, 1.1), vel, k % 2 ? 0.35 : -0.35);
  }
  if (section >= 1 && b % 4 === 3) add(t0 + 3 * beat, 3, piano(arp[4] + 12, 1.6), 0.06, 0.1); // small chime at phrase end
}
// normalize peak, write 16-bit stereo WAV
let peak = 0; for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
const g = 0.8 / peak, buf = Buffer.alloc(44 + N * 4);
buf.write("RIFF", 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28);
buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) { buf.writeInt16LE(Math.round(L[i] * g * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(R[i] * g * 32767), 46 + i * 4); }
fs.writeFileSync(OUT, buf);
console.log(MOOD, OUT, DUR + "s", bars + " bars");
