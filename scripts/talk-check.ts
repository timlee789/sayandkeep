import "dotenv/config";
import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { db } from "../src/lib/db";
import { localPath } from "../src/lib/storage";
import { CARD_BOX, TAKE_OFF_MAX, mouthRef, takeFraming, talkOf, talkTimeline } from "../src/lib/talking";

/**
 * ② quality check (SPEC-말하는영상-제작절차와-파라미터 7절), the same measurements every time:
 *   npm run talk-check -- C35 [out-dir]
 * For every take: framing (vs the card), mouth movement in the voice and in the pauses, how far the mouth
 * opens (vs the closed mouth of the last frame). For the video: a picture of every take join (±1 s).
 * The mouth window assumes the card's usual layout (CARD_PROMPT: chest up, centered).
 * The approved mouth size is per model (talking.ts mouthRef): H3 DEC-041, LongCat 1.6 DEC-046 (Tim 2026-12-07,
 * "Current setting"); a take outside it is marked CHECK. A LongCat take (640 px) is scaled to the 480 px card first.
 */
const run = promisify(execFile);
const FF = process.env.FFMPEG_PATH || "ffmpeg";
const WORK = process.env.WORK_DIR || "/Volumes/work";
/** the mouth in the 480 px card: x, y, w, h */
const MOUTH = { x: 195, y: 265, w: 100, h: 60 };
const MOVE = 1.2; // a 0.5 s bin with less movement than this = the mouth stands still

async function gray(file: string, crop: string, fps: number) {
  const { stdout } = await run(FF, ["-v", "error", "-i", file, "-vf", `${crop},format=gray`, "-r", String(fps), "-f", "rawvideo", "-"], { encoding: "buffer", maxBuffer: 1 << 28 });
  return stdout;
}

/** loudness (dBFS) of every 0.5 s of a sound file */
async function loudness(file: string) {
  const { stdout } = await run(FF, ["-v", "error", "-i", file, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], { encoding: "buffer", maxBuffer: 1 << 26 });
  const out: number[] = [];
  for (let i = 0; i + 8000 <= stdout.length; i += 8000) {
    let s = 0;
    for (let k = i; k < i + 8000; k += 2) s += stdout.readInt16LE(k) ** 2;
    out.push(20 * Math.log10(Math.max(1e-9, Math.sqrt(s / 4000) / 32768)));
  }
  return out;
}

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

async function main() {
  const code = process.argv[2];
  if (!code) throw new Error("usage: npm run talk-check -- C35 [out-dir]");
  const p = await db.project.findUniqueOrThrow({ where: { code } });
  const out = process.argv[3] ?? path.join(WORK, "10_Projects/5_SayAndKeep/_tests/_talk_check", code);
  await mkdir(out, { recursive: true });
  const tl = await talkTimeline(p.id);
  const jobs = (await db.aiJob.findMany({ where: { projectId: p.id, kind: "lipsync", step: "done" }, orderBy: { updatedAt: "desc" } })).filter((j) => talkOf(j)?.take);
  console.log(`${code} · ${tl?.takes.length ?? 0} takes · ${tl?.total.toFixed(1)} s`);
  console.log("take  framing-off  worst  voice-bins-moving  pause-still  mouth-move  mouth-open  verdict");
  const { x, y, w, h } = MOUTH;
  const moves: number[] = [];
  const refs = new Set<string>();
  for (const t of tl?.takes ?? []) {
    const job = jobs.find((j) => talkOf(j)!.part === t.part && Math.abs(talkOf(j)!.start - t.start) < 0.01);
    const asset = await db.sceneAsset.findFirst({ where: { sceneId: t.sceneId, kind: "talk", status: "ok", originalName: `talk_p${String(t.part).padStart(2, "0")}.mp4` }, orderBy: { createdAt: "desc" } });
    if (!job || !asset || !job.refPath) {
      console.log(`${t.part}  (no take)`);
      continue;
    }
    const file = await localPath(asset.filePath);
    const fr = await takeFraming(file);
    const ref = mouthRef(talkOf(job)!.model);
    refs.add(ref.decision);
    const raw = await gray(file, `scale=480:480,crop=${w}:${h}:${x}:${y}`, 24);
    const N = w * h;
    const n = Math.floor(raw.length / N);
    const last = n - 1;
    const open: number[] = [], move: number[] = [0];
    for (let f = 0; f < n; f++) {
      let o = 0, m = 0;
      for (let k = 0; k < N; k++) {
        o += Math.abs(raw[f * N + k] - raw[last * N + k]);
        if (f) m += Math.abs(raw[f * N + k] - raw[(f - 1) * N + k]);
      }
      open.push(o / N);
      if (f) move.push(m / N);
    }
    const db_ = await loudness(path.join(WORK, job.refPath));
    const bins = db_.map((d, b) => ({ d, move: mean(move.slice(b * 12, b * 12 + 12)), open: mean(open.slice(b * 12, b * 12 + 12)) }));
    const voice = bins.filter((b) => b.d > -35), pause = bins.filter((b) => b.d < -50);
    const moving = voice.filter((b) => b.move > MOVE).length;
    const still = pause.filter((b) => b.move <= MOVE).length;
    const mMove = mean(voice.map((b) => b.move));
    const why = [
      fr.off > TAKE_OFF_MAX && "framing",
      moving < voice.length * 0.98 && "mouth-still-in-voice",
      mMove > ref.moveMax && "mouth-too-big",
      mMove < ref.moveMin && "mouth-too-small",
    ].filter(Boolean);
    moves.push(mMove);
    console.log(
      `${String(t.part).padStart(4)}  ${(fr.off * 100).toFixed(0).padStart(10)}%  ${fr.worst.toFixed(1).padStart(5)}  ${`${moving}/${voice.length}`.padStart(17)}  ${`${still}/${pause.length}`.padStart(11)}  ${mMove.toFixed(1).padStart(10)}  ${mean(voice.map((b) => b.open)).toFixed(1).padStart(10)}  ${why.length ? `CHECK (${why.join(", ")})` : "OK"}`,
    );
  }
  if (moves.length) {
    const m = mean(moves);
    if (refs.size > 1) console.log(`mouth-move ${m.toFixed(1)} · takes from both models (${[...refs].join(", ")}): see each take's verdict`);
    else {
      const R = mouthRef([...refs][0] === "DEC-046" ? "longcat" : "h3");
      console.log(`mouth-move ${m.toFixed(1)} · approved ${R.move} (${R.moveMin}–${R.moveMax}, ${R.decision}) → ${m > R.moveMax ? "TOO BIG" : m < R.moveMin ? "TOO SMALL" : "same as approved"}`);
    }
  }
  if (p.autoVideoPath && tl) {
    const video = await localPath(p.autoVideoPath);
    const crop = `crop=${CARD_BOX.size}:${CARD_BOX.size}:${CARD_BOX.x}:${CARD_BOX.y}`;
    for (const t of tl.takes.slice(1)) {
      await run(FF, ["-v", "error", "-y", "-ss", String(Math.max(0, t.start - 1)), "-i", video, "-t", "2", "-vf", `fps=4,${crop},scale=160:160,tile=8x1`, "-frames:v", "1", path.join(out, `join_take${String(t.part).padStart(2, "0")}.jpg`)]);
    }
    await run(FF, ["-v", "error", "-y", "-ss", String(tl.span?.start ?? 0), "-i", video, "-t", String((tl.span?.end ?? 0) - (tl.span?.start ?? 0)), "-vf", `fps=1/3,${crop},scale=120:120,tile=10x8`, "-frames:v", "1", path.join(out, "person_every3s.jpg")]);
    console.log(`pictures: ${out} (join_takeNN.jpg = ±1 s around each join, person_every3s.jpg)`);
  }
}

main().finally(() => db.$disconnect());
