import { existsSync } from "node:fs";
import path from "node:path";
import library from "./moodLibrary.json";

/**
 * Screen C mood backgrounds (DEC-048/049; Tim picked them in T41, 2026-12-08): 10 moods × 3 clips from Pixabay
 * (content licence: commercial use), 1920×1080, 30 fps, light blur (DEC-049 5), no sound. The video files live
 * on the Work drive because the Mac worker renders (MOOD_LIBRARY_DIR points elsewhere); the list (moodLibrary.json,
 * made from moods_v01.json there) and a still of each clip (public/moods) travel with the app for the pages.
 */
export const MOOD_DIR = process.env.MOOD_LIBRARY_DIR || "/Volumes/work/10_Projects/5_SayAndKeep/_library/mood_v01";
export const MOODS = ["dawn", "morning", "clearday", "cloudy", "rain", "snow", "sunset", "night", "warmroom", "water"] as const;
export type Mood = (typeof MOODS)[number];
export const isMood = (m: unknown): m is Mood => (MOODS as readonly unknown[]).includes(m);
/** when the scenario has no mood and Claude cannot choose one: TALK_MOOD in the environment, else a calm morning */
export const DEFAULT_MOOD: Mood = isMood(process.env.TALK_MOOD) ? process.env.TALK_MOOD : "morning";

type Listed = { mood: string; id: number; file: string; duration: number };
const LIBRARY = (library as { clips: Listed[] }).clips;
export type MoodClip = { mood: Mood; id: number; file: string; duration: number };

/** the clip this project gets for the mood (the same every time for the same project, seed); from the list that travels with the app */
export function moodPick(mood: Mood, seed: string): Listed | null {
  const clips = LIBRARY.filter((c) => c.mood === mood);
  if (!clips.length) return null;
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return clips[h % clips.length];
}

/** the same clip with its video file (the Mac renders); another clip of the mood if that file is missing; null without the library */
export function moodClip(mood: Mood, seed: string): MoodClip | null {
  const first = moodPick(mood, seed);
  const all = [first, ...LIBRARY.filter((c) => c.mood === mood && c !== first)].filter(Boolean) as Listed[];
  // the library is a folder on the Mac (not part of the app): kept out of the build's file tracing
  const c = all.find((x) => existsSync(path.join(/*turbopackIgnore: true*/ MOOD_DIR, x.file)));
  return c ? { mood, id: c.id, file: path.join(/*turbopackIgnore: true*/ MOOD_DIR, c.file), duration: c.duration } : null;
}

/** a small still of the clip for pages (public/moods/<id>.jpg) */
export const moodStill = (id: number) => `/moods/${id}.jpg`;

/** what each mood looks like in the library (for Claude choosing, and for people) */
export const MOOD_LABEL: Record<Mood, string> = {
  dawn: "새벽 — 해 뜨기 전후의 푸른빛, 안개 낀 산과 호수",
  morning: "아침 햇살 — 안개 사이로 비치는 아침 해, 숲과 산",
  clearday: "맑은 낮 — 파란 하늘과 흰 구름, 풀밭",
  cloudy: "흐린 날 — 회색 구름과 안개, 가라앉은 하늘",
  rain: "비 — 창문에 맺힌 빗방울, 비 오는 풀밭",
  snow: "눈 — 눈 내리는 숲, 겨울",
  sunset: "노을 — 바다와 호수 위의 저녁 해",
  night: "밤 — 별 하늘, 눈 덮인 시골집 불빛, 도시 야경",
  warmroom: "따뜻한 실내 빛 — 촛불",
  water: "물 — 반짝이는 호수, 바다 물결",
};

/** DEC-049 1 (C3): the mood may change at most twice in a story; a change dissolves in over 2 s from its scene's start */
export const MOOD_CHANGES_MAX = 2;
export const MOOD_CHANGE_SEC = 2;

export type MoodChange = { sceneId: string; scene: number; mood: Mood };
/** Scenario.mood */
/** Scenario.mood; `ai`: what Claude chose, kept when the customer picks another mood (to go back to it) */
export type MoodPlan = { main: Mood; changes: MoodChange[]; by: "ai" | "default" | "customer"; why?: string; ai?: { main: Mood; changes: MoodChange[] } };

export function readMoodPlan(v: unknown): MoodPlan | null {
  const o = v as Partial<MoodPlan> | null;
  if (!o || !isMood(o.main)) return null;
  const changes = (Array.isArray(o.changes) ? o.changes : []).filter((c): c is MoodChange => !!c && typeof c.sceneId === "string" && isMood(c.mood));
  const ai = o.ai && isMood(o.ai.main) ? { main: o.ai.main, changes: (Array.isArray(o.ai.changes) ? o.ai.changes : []).filter((c) => c && typeof c.sceneId === "string" && isMood(c.mood)).slice(0, MOOD_CHANGES_MAX) } : undefined;
  return { main: o.main, changes: changes.slice(0, MOOD_CHANGES_MAX), by: o.by === "customer" || o.by === "default" ? o.by : "ai", ...(o.why ? { why: o.why } : {}), ...(ai ? { ai } : {}) };
}

/**
 * Keep only changes that fit (scene numbers are 1-based, in scenario order): not on a title card or the first
 * spoken scene, in order, at least two scenes after the previous start, a different mood, at most two.
 */
export function cleanChanges(main: Mood, asked: { scene: number; mood: Mood }[], scenes: { id: string; title: boolean }[]): MoodChange[] {
  const first = scenes.findIndex((s) => !s.title) + 1;
  if (!first) return [];
  const out: MoodChange[] = [];
  let from = first;
  let cur = main;
  for (const c of [...asked].sort((a, b) => a.scene - b.scene)) {
    const n = Math.round(c.scene);
    const s = scenes[n - 1];
    if (!s || s.title || n - from < 2 || c.mood === cur || out.length >= MOOD_CHANGES_MAX) continue;
    out.push({ sceneId: s.id, scene: n, mood: c.mood });
    from = n;
    cur = c.mood;
  }
  return out;
}
