import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { db } from "./db";
import { logEvent } from "./flow";
import { localPath, saveFile } from "./storage";
import { wordTimes, type Word } from "./transcribe";
import { readLine } from "./reading";
import { blockInfo } from "./readBlocks";
import { customerVoice } from "./reader";
import { addAsset, maybeReady } from "./collect";
import { norm } from "./draft";
import { loudness, snapCut, snapEnd, snapStart } from "./pauses";

/**
 * DEC-042 D2: the customer's own voice, cut per scene (Mac worker: ffmpeg).
 *   - 30-second readings (설계 2-3): each block recording is cut at the scene borders. The borders come
 *     from word times; without them, by the length of each scene's words.
 *   - 처음 녹음 그대로 (설계 1-2): each scene's words are found in the customer's first recording
 *     (word times + matching letters); a scene found well enough (OWN_MIN) is cut out of it, the
 *     others are read by the customer afterwards (back to "reading", only those scenes).
 *   - 내 목소리 read before paying (Tim 2026-12-06, ScriptRead): each scene's words are found in those readings
 *     the same way; a scene not found well enough is read by the customer afterwards ("reading").
 *   - The real-voice scenes of any video (sound "original"): where the quote is in the recording
 *     (clipStartSec/clipEndSec), so the edit uses that part and not the whole recording.
 * The pieces are saved as each scene's narration, as if read scene by scene: the lip-sync (②) and the
 * edit read them as before.
 */
const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";

/** A scene is taken from the first recording when at least this share of its letters is found there (설계 1-2: 0.8). */
export const OWN_MIN = 0.8;

type Ch = { c: string; t0: number; t1: number };
const KEEP = /[\p{L}\p{N}]/u;
const letters = (t: string) => [...t.toLowerCase()].filter((c) => KEEP.test(c));

/** The heard words as letters, each with its time (a word's time shared evenly by its letters). */
export function heardChars(words: Word[]): Ch[] {
  const out: Ch[] = [];
  for (const w of words) {
    const cs = letters(w.w);
    const step = (w.e - w.s) / Math.max(1, cs.length);
    cs.forEach((c, k) => out.push({ c, t0: w.s + step * k, t1: w.s + step * (k + 1) }));
  }
  return out;
}

/**
 * Where a text is in what was heard: every letter of the text, any stretch of the recording (semi-global
 * alignment). A letter of the text not heard costs 1; a heard letter not in the text (a filler, "음")
 * costs 0.4. Returns the first and last heard letter used and the share of the text's letters found.
 */
export function findText(text: string, heard: Ch[]): { from: number; to: number; score: number } | null {
  const a = letters(text);
  const n = a.length;
  const m = heard.length;
  if (!n || !m) return null;
  const GAP_TEXT = 1, GAP_HEARD = 0.4, SUB = 1;
  const W = m + 1;
  const trace = new Uint8Array((n + 1) * W); // 0 diagonal, 1 text letter skipped, 2 heard letter skipped
  let prev = new Float32Array(W); // row 0: the text may start anywhere in the recording
  let cur = new Float32Array(W);
  for (let i = 1; i <= n; i++) {
    cur[0] = i * GAP_TEXT;
    trace[i * W] = 1;
    for (let j = 1; j <= m; j++) {
      const d = prev[j - 1] + (a[i - 1] === heard[j - 1].c ? 0 : SUB);
      const u = prev[j] + GAP_TEXT;
      const l = cur[j - 1] + GAP_HEARD;
      if (d <= u && d <= l) {
        cur[j] = d;
        trace[i * W + j] = 0;
      } else if (u <= l) {
        cur[j] = u;
        trace[i * W + j] = 1;
      } else {
        cur[j] = l;
        trace[i * W + j] = 2;
      }
    }
    [prev, cur] = [cur, prev];
  }
  let end = 1;
  for (let j = 1; j <= m; j++) if (prev[j] < prev[end]) end = j; // ... and end anywhere
  let i = n;
  let j = end;
  let from = -1;
  let to = -1;
  let found = 0;
  while (i > 0 && j > 0) {
    const t = trace[i * W + j];
    if (t === 0) {
      if (a[i - 1] === heard[j - 1].c) found++;
      if (to < 0) to = j - 1;
      from = j - 1;
      i--;
      j--;
    } else if (t === 1) i--;
    else j--;
  }
  if (from < 0) return null;
  return { from, to, score: found / n };
}

/**
 * Where one scene's words are in a whole recording, with a little room before and after (not into the next words).
 * With the recording's loudness (pauses.ts) the cuts go into the real pauses: the word times come up to 0.4 s late.
 */
export function clipOf(text: string, heard: Ch[], dur: number, levels: number[] = []) {
  const f = findText(text, heard);
  if (!f) return null;
  const s0 = heard[f.from].t0;
  const e0 = heard[f.to].t1;
  const before = f.from > 0 ? heard[f.from - 1].t1 : 0;
  const after = f.to < heard.length - 1 ? heard[f.to + 1].t0 : dur;
  const s = snapStart(levels, s0) ?? Math.max(0, s0 - Math.min(0.25, Math.max(0, s0 - before) / 2));
  const e = snapEnd(levels, e0) ?? Math.min(dur || e0 + 0.4, e0 + Math.min(0.4, Math.max(0, after - e0) / 2));
  // a very short piece whose two ends fell into one pause: as the word times say
  return e - s >= Math.min(0.3, (e0 - s0) / 2) ? { s, e, score: f.score } : { s: s0, e: e0, score: f.score };
}

/**
 * The borders of the scenes in one block recording. Every piece follows the last, so nothing is lost.
 * By word times when every scene is found in order; otherwise by the length of each scene's words.
 */
export function splitBlock(texts: string[], words: Word[] | null, dur: number, levels: number[] = []): { s: number; e: number; score: number | null }[] {
  const first = words?.length ? Math.max(0, words[0].s - 0.3) : 0;
  const last = words?.length ? Math.min(dur || Infinity, words[words.length - 1].e + 0.6) : dur;
  const start = Math.min(first, Math.max(0, last - 0.5));
  const end = Math.max(last, start + 0.5);
  if (texts.length === 1) return [{ s: start, e: end, score: null }];
  const heard = words?.length ? heardChars(words) : [];
  const found = heard.length ? texts.map((t) => findText(t, heard)) : [];
  const inOrder =
    found.length === texts.length && found.every((f, k) => f && f.score >= 0.5 && (k === 0 || f.from > (found[k - 1]?.to ?? -1)));
  const cuts: number[] = [];
  if (inOrder) {
    for (let k = 1; k < texts.length; k++) {
      const a = heard[found[k - 1]!.to].t1;
      const b = heard[found[k]!.from].t0;
      const c = snapCut(levels, b);
      cuts.push(c !== null && c > (cuts[k - 2] ?? start) + 0.3 ? c : a <= b ? (a + b) / 2 : b);
    }
  } else {
    const sizes = texts.map((t) => Math.max(1, letters(t).length));
    const total = sizes.reduce((x, y) => x + y, 0);
    let at = 0;
    for (let k = 0; k < texts.length - 1; k++) {
      at += sizes[k];
      cuts.push(start + ((end - start) * at) / total);
    }
  }
  const edges = [start, ...cuts, end];
  return texts.map((_, k) => ({ s: edges[k], e: Math.max(edges[k + 1], edges[k] + 0.3), score: inOrder ? found[k]!.score : null }));
}

/** One piece of a recording as its own file (m4a), with short fades so it does not click. */
export async function cutAudio(src: string, s: number, e: number, out: string) {
  const d = Math.max(0.2, e - s);
  const fade = Math.min(0.08, d / 4);
  // cut inside the filter (atrim), so the fades are timed on the piece, not on the whole recording
  await run(FFMPEG, [
    "-v", "error", "-y", "-i", src, "-vn", "-ac", "1", "-ar", "48000",
    "-af", `atrim=start=${s.toFixed(3)}:end=${(s + d).toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.03,afade=t=out:st=${(d - fade).toFixed(3)}:d=${fade.toFixed(3)}`,
    "-c:a", "aac", "-b:a", "128k", out,
  ]);
}

async function seconds(file: string) {
  const { stdout } = await run(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return Number(stdout.trim()) || 0;
}

/** Word times with a cost row (Job "word_times"), like every other speech-to-text call. Null on failure. */
export async function wordTimesLogged(projectId: string, audio: Buffer, mime: string, sec: number, hear: typeof wordTimes = wordTimes) {
  const key = `word_times:${projectId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  try {
    const r = await hear(audio, mime);
    await db.job.create({ data: { projectId, type: "word_times", key, status: r?.words.length ? "done" : "fallback", model: r?.model ?? null, audioSeconds: Math.round(sec), error: r ? null : "no speech-to-text key" } });
    return r;
  } catch (error) {
    await db.job.create({ data: { projectId, type: "word_times", key, status: "failed", audioSeconds: Math.round(sec), error: error instanceof Error ? error.message.slice(0, 300) : "unknown error" } });
    return null;
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * 7-step narrator story: a real-voice scene whose words are not found in the recording is read by the narrator. The quote
 * is approved text (scenario.ts lets no other through); should it not be, throw: the story stops and Tim is told.
 * Nothing else may play here: never the whole recording.
 */
export async function giveToNarrator(projectId: string, scene: { id: string; originalQuote: string | null }) {
  const quote = scene.originalQuote?.trim() ?? "";
  const text = await db.draft.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, select: { paragraphs: { orderBy: { order: "asc" }, select: { text: true } } } });
  if (!norm(quote) || !norm(text?.paragraphs.map((x) => x.text).join(" ") ?? "").includes(norm(quote))) throw new Error("a real-voice scene was not found in the recording and is not approved text");
  await db.scene.update({
    where: { id: scene.id },
    data: { sound: "narration", narration: quote, originalTellingId: null, originalQuote: null, clipTellingId: null, clipStartSec: null, clipEndSec: null },
  });
}

/** A failed cut is tried again every 10 minutes (worker), each time asking speech-to-text: this often and no more. */
const TRIES_A_DAY = 6;
const TRIES_IN_ALL = 30;

/**
 * Stories waiting for their voice to be cut. One that failed 6 times in 24 hours waits for the next day; one that failed
 * 30 times waits for Tim (told at the first failure, timAlert.ts): making its scenes again starts the count anew.
 */
export async function voicesToCut(): Promise<{ id: string; code: string }[]> {
  const all = await db.project.findMany({
    where: { status: "voice_cutting", canceledAt: null, erasedAt: null },
    select: { id: true, code: true, events: { where: { type: { in: ["voice_cut_failed", "making_started", "reading_done"] } }, orderBy: { createdAt: "desc" }, take: TRIES_IN_ALL, select: { type: true, createdAt: true } } },
  });
  const day = Date.now() - 24 * 3600 * 1000;
  return all.flatMap(({ id, code, events }) => {
    const go = events.findIndex((e) => e.type !== "voice_cut_failed"); // where this go began
    const failed = go < 0 ? events : events.slice(0, go);
    return failed.length >= TRIES_IN_ALL || failed.filter((e) => e.createdAt.getTime() > day).length >= TRIES_A_DAY ? [] : [{ id, code }];
  });
}

/** The worker's step for a project in "voice_cutting". hear: for tests. */
export async function cutVoice(projectId: string, hear: typeof wordTimes = wordTimes) {
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (project.status !== "voice_cutting") return null;
  const dir = await mkdtemp(path.join(os.tmpdir(), "sayandkeep-voice-"));
  const made = { blocks: 0, pieces: 0, clips: 0, missing: 0 };
  const load = () =>
    db.scenario.findFirst({
      where: { projectId, status: "approved" },
      orderBy: { version: "desc" },
      include: { scenes: { orderBy: { order: "asc" }, include: { assets: { where: { kind: { in: ["narration", "block"] }, status: "ok" }, orderBy: { createdAt: "desc" } } } } },
    });
  try {
    const sc = await load();
    if (!sc) throw new Error("no approved scenario");

    // 1. The 30-second readings → one piece per scene
    for (const b of sc.scenes.flatMap((s) => s.assets.filter((a) => a.kind === "block"))) {
      const info = blockInfo(b.block);
      const scenes = (info?.sceneIds ?? []).map((id) => sc.scenes.find((s) => s.id === id));
      if (!info || !scenes.length || scenes.some((s) => !s)) {
        await db.sceneAsset.update({ where: { id: b.id }, data: { status: "replaced" } }); // its scenes are gone (another scenario)
        continue;
      }
      const src = await localPath(b.filePath);
      const dur = await seconds(src);
      const words = info.words?.length ? info.words : ((await wordTimesLogged(projectId, await readFile(src), b.mime, dur, hear))?.words ?? null);
      const parts = splitBlock(scenes.map((s) => readLine(s!)), words, dur, await loudness(src));
      for (const [k, s] of scenes.entries()) {
        const out = path.join(dir, `b${b.blockNo}_${k}.m4a`);
        await cutAudio(src, parts[k].s, parts[k].e, out);
        const key = await saveFile(projectId, "audio/mp4", await readFile(out));
        const a = await addAsset({ sceneId: s!.id, kind: "narration", source: "customer", filePath: key, mime: "audio/mp4", originalName: `block${pad(b.blockNo ?? 0)}_scene${pad(s!.order + 1)}.m4a`, tool: "reading_block" });
        await db.sceneAsset.update({ where: { id: a.id }, data: { blockNo: b.blockNo, match: parts[k].score } });
        made.pieces++;
      }
      await db.sceneAsset.update({ where: { id: b.id }, data: { status: "cut" } });
      made.blocks++;
    }

    // 2. The first recording: 처음 녹음 그대로, and the real-voice scenes of any video;
    //    Tim 2026-12-06: or the script read in the popup at 3 대본 녹음 (내 목소리), keyed "read:<id>"
    const own = project.narrationVoice === "self_original";
    const reads = project.narrationVoice === "self_read" ? await db.scriptRead.findMany({ where: { projectId, status: "ok" }, orderBy: { no: "asc" } }) : [];
    const now = (await load())!;
    const has = (s: (typeof now.scenes)[number]) => s.assets.some((a) => a.kind === "narration");
    const want = now.scenes.filter(
      (s) =>
        !has(s) &&
        (((own || reads.length > 0) && readLine(s)) || (s.sound === "original" && s.originalTellingId && s.originalQuote?.trim() && s.clipTellingId !== s.originalTellingId)),
    );
    if (want.length) {
      const heard = new Map<string, { ch: Ch[]; dur: number; src: string; levels: number[] }>();
      for (const r of reads) {
        const src = await localPath(r.audioPath);
        const dur = await seconds(src);
        const wt = await wordTimesLogged(projectId, await readFile(src), r.audioMime, dur, hear);
        if (wt?.words.length) heard.set(`read:${r.id}`, { ch: heardChars(wt.words), dur, src, levels: await loudness(src) });
      }
      const tellings = await db.telling.findMany({ where: { projectId, audioPath: { not: null } }, orderBy: { createdAt: "asc" } });
      for (const t of tellings) {
        if (!own && !want.some((s) => s.originalTellingId === t.id)) continue;
        const src = await localPath(t.audioPath!);
        const dur = await seconds(src);
        const wt = await wordTimesLogged(projectId, await readFile(src), t.audioMime ?? "audio/webm", dur, hear);
        if (wt?.words.length) heard.set(t.id, { ch: heardChars(wt.words), dur, src, levels: await loudness(src) });
      }
      let unheard = 0;
      for (const s of want) {
        const quote = s.sound === "original" && s.originalQuote?.trim() ? s.originalQuote : readLine(s);
        const pool =
          s.sound === "original" && s.originalTellingId
            ? [s.originalTellingId]
            : reads.length > 0
              ? [...heard.keys()].filter((k) => k.startsWith("read:"))
              : [...heard.keys()];
        let best: { id: string; s: number; e: number; score: number } | null = null;
        for (const id of pool) {
          const h = heard.get(id);
          const c = h && clipOf(quote, h.ch, h.dur, h.levels);
          if (c && (!best || c.score > best.score)) best = { id, ...c };
        }
        if (!best || best.score < OWN_MIN) {
          made.missing++;
          // a narrator story has nobody to read it again: the narrator does, before the Typecast step. Not when the recording
          // gave no words at all (speech-to-text down): the customer's voice would be gone for good
          if (project.steps7 && s.sound === "original" && !customerVoice(project.narrationVoice)) {
            if (heard.has(s.originalTellingId!)) await giveToNarrator(projectId, s);
            else unheard++;
          }
          continue;
        }
        const fromRead = best.id.startsWith("read:");
        if (!fromRead) {
          await db.scene.update({ where: { id: s.id }, data: { clipTellingId: best.id, clipStartSec: best.s, clipEndSec: best.e } });
          made.clips++;
          if (!own) continue; // a real-voice scene of a narrator video: the edit cuts it (autoEdit)
        }
        const out = path.join(dir, `own_${s.order}.m4a`);
        await cutAudio(heard.get(best.id)!.src, best.s, best.e, out);
        const key = await saveFile(projectId, "audio/mp4", await readFile(out));
        const a = await addAsset({
          sceneId: s.id,
          kind: "narration",
          source: "customer",
          filePath: key,
          mime: "audio/mp4",
          originalName: `${fromRead ? "read" : "own"}_scene${pad(s.order + 1)}.m4a`,
          tool: fromRead ? "script_read" : "own_voice",
        });
        await db.sceneAsset.update({ where: { id: a.id }, data: { match: best.score } });
        made.pieces++;
      }
      // after the others, so only these recordings are asked again
      if (unheard) throw new Error(`speech-to-text gave no words for ${unheard} real-voice scene(s)`);
    }

    // 3. Next: the customer reads what is still missing, or the pictures go on
    const after = (await load())!;
    const left = customerVoice(project.narrationVoice) ? after.scenes.filter((s) => readLine(s) && !s.assets.some((a) => a.kind === "narration")).length : 0;
    if (left > 0) {
      const n = await db.project.updateMany({ where: { id: projectId, status: "voice_cutting" }, data: { status: "reading", stage: 8 } });
      await logEvent(projectId, "voice_cut", { ...made, left, next: "reading" });
      if (n.count) {
        const { addText } = await import("./texts");
        await addText(projectId, "reading_ready").catch(() => null);
      }
    } else {
      await db.project.updateMany({
        where: { id: projectId, status: "voice_cutting" },
        data: { status: "collecting_assets", stage: 8, ...(customerVoice(project.narrationVoice) ? { readingOkAt: new Date() } : {}) },
      });
      await logEvent(projectId, "voice_cut", { ...made, left: 0, next: "pictures" });
      await maybeReady(projectId);
    }
    return { ...made, left };
  } catch (error) {
    await logEvent(projectId, "voice_cut_failed", { error: error instanceof Error ? error.message.slice(0, 300) : String(error) });
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
