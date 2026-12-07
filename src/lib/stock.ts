import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import sharp from "sharp";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { saveFile } from "./storage";

/**
 * Tim 2026-12-07: "이 섞어서 사용하는 방식을 내가 들어가는 영상에 넣어주세요". The backgrounds of 내가 들어가는 영상
 * (talking) come from Pixabay first — real filmed footage — and from ComfyUI only when nothing there fits
 * (C75 test: the sea and the sky were much better from Pixabay, a quiet dining table or a living room was not).
 * Tim 2026-12-07 (2): "사진과 영상이 섞여서 나오니까 좀 이상한데 아예 다 Pixabay에서 관련 영상을 다운받아 전부 영상으로
 * 하는 것은 어떨까요. 관련성이 조금 떨어지더라도" — every background is a clip; the match may be loose (the mood,
 * the light, the kind of place). ComfyUI draws only when no acceptable clip turns up at all.
 *
 * Runs where the AI jobs run (the Mac worker, or the local server): it downloads and cuts video with ffmpeg.
 * Pixabay rules (API docs, terms of 2026-10-20): 100 requests / 60 s per key, results cached 24 hours, no mass
 * download — one story is about 10 scenes × 3 searches; commercial use, no credit required. What was used is
 * recorded (event stock_used: Pixabay id, author, page) in case YouTube's Content ID claims it.
 */

const KEY = () => process.env.PIXABAY_API || process.env.PIXABAY_API_KEY || "";
/** Pixabay is used only when its key is set (PIXABAY_API in .env / .env.worker) and Claude can choose. */
export const stockOn = () => Boolean(KEY()) && hasClaudeCredentials();

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const run = promisify(execFile);
const MIN_SEC = 10; // shorter clips loop visibly behind the talking person
const KEEP_SEC = 30; // the render loops the clip when the reading is longer

type Hit = { id: number; user: string; pageURL: string; tags: string; duration: number; thumb: string; file: string; width: number };
export type StockPick = Hit & { reason: string };

// --- Pixabay search (24-hour cache, gentle pace) --------------------------------------------

const cache = new Map<string, { at: number; hits: Hit[] }>();
let lastCall = 0;

async function searchVideos(q: string): Promise<Hit[]> {
  const url = `https://pixabay.com/api/videos/?key=${KEY()}&q=${encodeURIComponent(q.slice(0, 100))}&video_type=film&safesearch=true&min_width=1920&per_page=10`;
  const hit = cache.get(q);
  if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return hit.hits;
  const wait = 700 - (Date.now() - lastCall);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Pixabay ${res.status}`);
  const data = (await res.json()) as { hits: Record<string, unknown>[] };
  type R = { url: string; width: number; thumbnail: string };
  const hits = data.hits
    .map((h) => {
      const v = h.videos as Record<"large" | "medium", R>;
      // a 1080p file or better: medium when it is (newer videos), else large (may be 4K; cut down below)
      const r = v.medium?.width >= 1920 ? v.medium : v.large?.url && v.large.width >= 1920 ? v.large : null;
      if (!r) return null;
      return { id: h.id as number, user: String(h.user ?? ""), pageURL: String(h.pageURL ?? ""), tags: String(h.tags ?? ""), duration: Number(h.duration ?? 0), thumb: v.medium.thumbnail, file: r.url, width: r.width };
    })
    .filter((x): x is Hit => Boolean(x));
  cache.set(q, { at: Date.now(), hits });
  return hits;
}

// --- Claude: what to look for, then which one ---------------------------------------------------

const Words = z.object({
  queries: z.array(z.string()),
  must: z.array(z.string()),
});
const WORDS_SYSTEM = `You prepare a stock-footage search on Pixabay for one background scene of a video. A person's photo talks in front of the background, so the background itself has no people.
- queries: 4 short English queries (1-4 words), plain visual nouns, most specific first (sea, storm clouds, dawn horizon, rainy window, autumn street). The last one must be general enough that footage surely exists: the mood, the light or the kind of place (e.g. "warm lamp light", "quiet room evening", "city night lights").
- must: 1-3 short things (Korean) the footage should ideally show (e.g. "바다", "밤", "식탁"). They guide the choice; a looser match is accepted.
Every scene gets a filmed background, even a specific room or something of another era: then look for footage with the same mood and light.
If customer words are given, they say what they want instead; follow them.`;

const Pick = z.object({ pick: z.number(), ok: z.boolean(), reason: z.string() });
const PICK_SYSTEM = `You choose a background for one scene of a video in which a person's photo talks in front of it.
Pick the candidate that fits the scene best: the "must" items first, else the same kind of place, time of day, light and mood. A loose match is fine — every scene should get a filmed background.
Never pick: recognizable people or faces, logos or brands, readable text, watermarks, famous landmarks or buildings, anything violent or disturbing.
ok=false only when every candidate is one of those (or clearly clashes with the scene's mood, e.g. a party for a sad scene).
pick: the candidate number (1-based) of the best one, 0 if none is acceptable. reason: one short Korean sentence.`;

async function claudeJob(projectId: string, type: string, fn: (ai: Anthropic) => Promise<{ model: string; usage: { input_tokens: number; output_tokens: number } }>) {
  const key = `${type}:${projectId}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
  try {
    const res = await fn(new Anthropic());
    await db.job.create({ data: { projectId, type, key, status: "done", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens } });
    return true;
  } catch (error) {
    await db.job.create({ data: { projectId, type, key, status: "failed", model: claudeModel(), error: describeError(error) } }).catch(() => null);
    return false;
  }
}

/**
 * Find footage for one scene. null: nothing fits (or Pixabay / Claude failed) — the scene is drawn by ComfyUI.
 * `exclude`: Pixabay ids already used in this story (no clip twice) or shown for this scene before.
 */
export async function findStock(a: { projectId: string; visual: string; narration: string; words?: string | null; exclude: number[] }): Promise<StockPick | null> {
  if (!stockOn()) return null;
  let words: z.infer<typeof Words> | null = null;
  await claudeJob(a.projectId, "stock_words", async (ai) => {
    const res = await ai.beta.messages.parse({
      model: claudeModel(),
      max_tokens: 1500,
      output_config: { effort: "low", format: betaZodOutputFormat(Words) },
      system: WORDS_SYSTEM,
      messages: [{ role: "user", content: `<scene>\n보일 것: ${a.visual}\n들릴 말: ${a.narration || "(없음)"}\n</scene>${a.words ? `\n<customer_words>\n${a.words.slice(0, 500)}\n</customer_words>` : ""}` }],
    });
    words = res.parsed_output ?? null;
    return res;
  });
  const w = words as z.infer<typeof Words> | null;
  if (!w || !w.queries.length) return null;

  // candidates: long enough clips first, never one already used
  let cands: Hit[] = [];
  try {
    for (const q of w.queries.slice(0, 4)) {
      for (const h of await searchVideos(q)) if (!a.exclude.includes(h.id) && !cands.some((c) => c.id === h.id)) cands.push(h);
      if (cands.filter((c) => c.duration >= MIN_SEC).length >= 14) break;
    }
  } catch {
    return null;
  }
  const long = cands.filter((c) => c.duration >= MIN_SEC);
  cands = (long.length >= 4 ? long : cands).slice(0, 14);
  if (!cands.length) return null;

  const thumbs = (
    await Promise.all(
      cands.map(async (c) => {
        try {
          const r = await fetch(c.thumb);
          return (await sharp(Buffer.from(await r.arrayBuffer())).resize(640, 360, { fit: "cover" }).jpeg({ quality: 80 }).toBuffer()).toString("base64");
        } catch {
          return null;
        }
      }),
    )
  ).map((b, i) => ({ b, c: cands[i] }));
  const shown = thumbs.filter((t): t is { b: string; c: Hit } => Boolean(t.b));
  if (!shown.length) return null;
  let pick: z.infer<typeof Pick> | null = null;
  await claudeJob(a.projectId, "stock_pick", async (ai) => {
    const res = await ai.beta.messages.parse({
      model: claudeModel(),
      max_tokens: 1500,
      output_config: { effort: "low", format: betaZodOutputFormat(Pick) },
      system: PICK_SYSTEM,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: `장면: ${a.visual}${a.words ? `\n고객이 바라는 것: ${a.words.slice(0, 300)}` : ""}\nmust: ${w.must.join(", ")}` },
            ...shown.flatMap((t, i) => [
              { type: "text" as const, text: `후보 ${i + 1} (${t.c.duration}초)` },
              { type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: t.b } },
            ]),
          ],
        },
      ],
    });
    pick = res.parsed_output ?? null;
    return res;
  });
  const p = pick as z.infer<typeof Pick> | null;
  const chosen = p && p.ok && p.pick > 0 ? shown[p.pick - 1]?.c : null;
  return chosen ? { ...chosen, reason: p!.reason } : null;
}

/** Download the clip and keep KEEP_SEC seconds as 1920×1080 without sound (one file of a few MB). */
export async function fetchStock(projectId: string, pick: StockPick): Promise<{ filePath: string; name: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sk-stock-"));
  try {
    const src = path.join(dir, "src.mp4");
    const out = path.join(dir, "out.mp4");
    const res = await fetch(pick.file);
    if (!res.ok) throw new Error(`Pixabay 파일 ${res.status}`);
    await writeFile(src, Buffer.from(await res.arrayBuffer()));
    await run(FFMPEG, [
      "-y", "-v", "error", "-i", src, "-t", String(KEEP_SEC),
      "-vf", "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,fps=30",
      "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out,
    ], { maxBuffer: 1 << 24 });
    const filePath = await saveFile(projectId, "video/mp4", await readFile(out));
    return { filePath, name: `pixabay_${pick.id}.mp4` };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => null);
  }
}

/** Pixabay ids already used in this story (a clip is not used twice) — from the asset names. */
export async function usedStock(projectId: string, sceneId?: string) {
  const assets = await db.sceneAsset.findMany({
    where: { kind: "visual", tool: "Pixabay", scene: sceneId ? { id: sceneId } : { scenario: { projectId } } },
    select: { originalName: true },
  });
  return assets.map((x) => Number(x.originalName.match(/pixabay_(\d+)/)?.[1])).filter((n) => Number.isFinite(n));
}
