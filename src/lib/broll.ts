import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import sharp from "sharp";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { logEvent } from "./flow";
import { estimateSec } from "./scenario";
import { loadFile } from "./storage";

/**
 * Screen C, C4 (DEC-049 2·3, design §4): the customer's photos as B-roll. After the words are final the customer
 * may add photos ("사진 넣기"); Claude looks at each one (and its one-line note) and picks the sentence it goes with;
 * the customer can move it or take it out. In the video a photo covers the screen for 4~6 s from 0.8 s after its
 * sentence starts, slowly zooming, fading in and out over 0.5 s; the voice and the subtitles go on (T40 sample C).
 */
export const BROLL = {
  /** at most one picture for every this many seconds of video (5 minutes: 15) */
  everySec: 20,
  /** the person is seen at least this long between two pictures */
  personSec: 4,
  /** a picture comes in this long after its sentence starts (the person first) */
  after: 0.8,
  minSec: 4,
  maxSec: 6,
  fadeSec: 0.5,
  /** slow zoom: 8 % in or out */
  zoom: 0.08,
  /** a photo whose long side is smaller is shown in a frame on the mood background, not stretched */
  smallPx: 1000,
} as const;

/** a scene's words as sentences (as they are read: split after . ? ! …) */
export function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.?!…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const chars = (s: string) => s.replace(/\s/g, "").length;

/** where each sentence is heard in its scene (seconds from the scene start): by letters, as the subtitles are timed */
export function sentenceSpans(text: string, audioSec: number, lead = 0.25) {
  const ss = sentencesOf(text);
  const sum = ss.reduce((a, s) => a + chars(s), 0) || 1;
  const span = Math.max(0.5, audioSec - lead);
  let t = lead;
  return ss.map((s) => {
    const d = (span * chars(s)) / sum;
    const out = { text: s, from: t, to: t + d };
    t += d;
    return out;
  });
}

export type SceneTime = { sceneId: string; start: number; dur: number; audioSec: number; text: string; title: boolean };
export const timesTotal = (times: SceneTime[]) => (times.length ? times[times.length - 1].start + times[times.length - 1].dur : 0);
type SceneLike = { id: string; order: number; choice: string | null; method: string; narration: string; sound: string; originalQuote: string | null; durationSec: number };

export const sceneWords = (s: SceneLike) => (s.sound === "original" ? (s.originalQuote ?? "") : s.sound === "narration" ? s.narration : "");
const isTitle = (s: SceneLike) => (s.choice ?? s.method) === "title_card";

/** before the reading is measured (the customer's page): times from the words, about 4 letters a second */
export function estimatedTimes(scenes: SceneLike[]): SceneTime[] {
  let at = 0;
  return [...scenes]
    .sort((a, b) => a.order - b.order)
    .map((s) => {
      const text = sceneWords(s);
      const dur = isTitle(s) ? Math.max(s.durationSec, 2.5) : Math.max(estimateSec(text), 2.5);
      const out = { sceneId: s.id, start: at, dur, audioSec: Math.max(0.5, dur - 1), text, title: isTitle(s) };
      at += dur;
      return out;
    });
}

type KeptTime = { sceneId: string; start: number; dur: number; audioSec: number };
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * On the worker, where the readings are files: the real scene times, as the render will lay them (talkTimeline).
 * Kept with the event photos_ready, so the customer's page (Vercel, no ffprobe) shows the right times. Null if not measurable.
 */
export async function measuredTimes(projectId: string): Promise<KeptTime[] | null> {
  try {
    const { talkTimeline } = await import("./talking");
    const tl = await talkTimeline(projectId);
    return tl ? tl.scenes.map((s) => ({ sceneId: s.sceneId, start: r3(s.start), dur: r3(s.dur), audioSec: r3(s.audioSec || s.dur) })) : null;
  } catch (error) {
    console.warn(`[broll] ${projectId}: could not measure the readings: ${describeError(error)}`);
    return null;
  }
}

/** the scene times for placing photos and for the page: measured when the photo page opened (real), else estimated */
export async function storyTimes(projectId: string, scenes: SceneLike[]): Promise<{ times: SceneTime[]; real: boolean }> {
  const sorted = [...scenes].sort((a, b) => a.order - b.order);
  const ev = await db.event.findFirst({ where: { projectId, type: "photos_ready" }, orderBy: { createdAt: "desc" } });
  const kept = (ev?.detail as { times?: KeptTime[] } | null)?.times;
  if (kept?.length === sorted.length && kept.every((t, i) => t.sceneId === sorted[i].id))
    return { real: true, times: kept.map((t, i) => ({ ...t, text: sceneWords(sorted[i]), title: isTitle(sorted[i]) })) };
  return { real: false, times: estimatedTimes(sorted) };
}

export type Placed = { id: string; sceneId: string | null; sentence: number | null };
export type Laid = { id: string; at: number; dur: number; sceneNo: number; text: string };

/**
 * Lay the pictures on the timeline, in sentence order: not in the first or the last spoken scene, one per sentence,
 * the person seen BROLL.personSec between two, at most one per BROLL.everySec of video. What does not fit is
 * returned in `left` (the customer picks another sentence).
 */
export function layBroll(items: Placed[], times: SceneTime[], total: number) {
  const spoken = times.map((t, i) => ({ t, i })).filter((x) => !x.t.title && x.t.text);
  const firstNo = spoken[0]?.i ?? -1;
  const lastNo = spoken[spoken.length - 1]?.i ?? -1;
  const cap = Math.floor(total / BROLL.everySec);
  const at = (it: Placed) => {
    const i = times.findIndex((t) => t.sceneId === it.sceneId);
    if (i < 0 || it.sentence === null) return null;
    const sp = sentenceSpans(times[i].text, times[i].audioSec)[it.sentence];
    if (!sp) return null;
    return { i, sp, start: times[i].start + sp.from + BROLL.after, dur: Math.min(BROLL.maxSec, Math.max(BROLL.minSec, sp.to - sp.from)) };
  };
  const laid: Laid[] = [];
  const left: { id: string; why: "scene" | "close" | "many" | "nowhere" }[] = [];
  const cands = items
    .map((it) => ({ it, a: at(it) }))
    .sort((x, y) => (x.a?.start ?? Infinity) - (y.a?.start ?? Infinity));
  let end = -Infinity;
  const used = new Set<string>();
  for (const { it, a } of cands) {
    if (!a) left.push({ id: it.id, why: "nowhere" });
    else if (a.i === firstNo || a.i === lastNo || times[a.i].title) left.push({ id: it.id, why: "scene" });
    else if (used.has(`${it.sceneId}:${it.sentence}`) || a.start - end < BROLL.personSec) left.push({ id: it.id, why: "close" });
    else if (laid.length >= cap || a.start + a.dur > total) left.push({ id: it.id, why: "many" });
    else {
      laid.push({ id: it.id, at: a.start, dur: a.dur, sceneNo: a.i + 1, text: a.sp.text });
      used.add(`${it.sceneId}:${it.sentence}`);
      end = a.start + a.dur;
    }
  }
  return { laid, left, cap, firstNo, lastNo };
}

/** the scenario the B-roll belongs to, with its scenes in order */
async function scenarioOf(projectId: string) {
  return db.scenario.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { scenes: { orderBy: { order: "asc" } } } });
}

/** photos that can be shown: images the family did not hold back, not the face photo the speaking card was made from */
export async function usablePhotos(projectId: string) {
  const { lookPhotoId } = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { lookPhotoId: true } });
  return db.showing.findMany({
    // familyOk is empty for most photos: `NOT familyOk = false` would drop those too (SQL null), so say it both ways
    where: { projectId, mime: { startsWith: "image/" }, OR: [{ familyOk: null }, { familyOk: true }], ...(lookPhotoId ? { NOT: { id: lookPhotoId } } : {}) },
    orderBy: { createdAt: "asc" },
  });
}

const PlaceSchema = z.object({
  photos: z.array(z.object({ photo: z.string(), sentence: z.string().nullable(), why: z.string() })),
});

export const PLACE_SYSTEM = `당신은 SayAndKeep의 영상 편집자입니다. 고객(주로 어르신)이 자기 이야기를 직접 읽는 영상에, 고객이 보내 주신 사진을 몇 초씩 화면 가득 보여 줍니다. 사진마다 그 사진이 나올 문장을 하나 고릅니다.

원칙
- 사진에 보이는 것과 문장의 내용이 실제로 이어지는 곳을 고릅니다 (가게 사진 → 가게 이야기, 젊은 날의 사진 → 그때 이야기). 고객의 한 줄 설명이 있으면 그것을 먼저 믿습니다.
- 맞는 문장이 없으면 sentence를 null로 둡니다 — 억지로 넣지 않습니다. 그러면 고객이 직접 고릅니다.
- "(사진 넣지 않음)"이라고 적힌 장면의 문장은 고르지 않습니다 (첫 장면과 끝 장면).
- 사진 두 장을 같은 문장에 넣지 않습니다. 사진끼리는 되도록 떨어지게 (사이에 말하는 사람이 4초 넘게 보이도록).
- why: 고른 까닭을 한 문장으로 (관리자가 봄). 외래어와 이모지를 쓰지 않습니다.`;

/**
 * Claude looks at the photos that have no place yet and picks a sentence for each; the code then lays them by the
 * rules (layBroll) with the pictures already placed. Photos without a fitting sentence wait for the customer
 * (status unplaced). Never throws; returns how many were placed.
 */
export async function placePhotos(projectId: string, opts: { ifIdle?: boolean } = {}) {
  const sc = await scenarioOf(projectId);
  if (!sc) return 0;
  const [photos, rows] = await Promise.all([usablePhotos(projectId), db.broll.findMany({ where: { projectId, scenarioId: sc.id, kind: "photo" } })]);
  const fresh = photos.filter((p) => !rows.some((r) => r.showingId === p.id));
  if (!fresh.length) return 0;
  // the page's late retry (it refreshes every few seconds): not while another placement is still running
  if (opts.ifIdle && (await db.event.count({ where: { projectId, type: "broll_placing", createdAt: { gt: new Date(Date.now() - 2 * 60 * 1000) } } }))) return 0;
  await logEvent(projectId, "broll_placing", { photos: fresh.length });
  const { times } = await storyTimes(projectId, sc.scenes);
  const total = timesTotal(times);
  const { firstNo, lastNo } = layBroll([], times, total);
  // the sentences, numbered across the story
  const refs: { ref: string; sceneId: string; sentence: number }[] = [];
  const lines = times.map((t, i) => {
    if (t.title || !t.text) return `[장면 ${i + 1}] (글자 화면)`;
    const ss = sentencesOf(t.text).map((s, k) => {
      const ref = `S${refs.length + 1}`;
      refs.push({ ref, sceneId: t.sceneId, sentence: k });
      return `  ${ref}: ${s}`;
    });
    return `[장면 ${i + 1}]${i === firstNo || i === lastNo ? " (사진 넣지 않음)" : ""}\n${ss.join("\n")}`;
  });
  const placedNow = rows.filter((r) => r.status === "placed" && r.sceneId);
  const taken = placedNow.map((r) => refs.find((x) => x.sceneId === r.sceneId && x.sentence === r.sentence)?.ref).filter(Boolean);

  let picks: { photo: string; sentence: string | null; why: string }[] = [];
  const key = `broll_place:${sc.id}:${Date.now()}`;
  if (hasClaudeCredentials()) {
    type Block = { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: "image/jpeg"; data: string } };
    const content: Block[] = [{ type: "text", text: `<scenes>\n${lines.join("\n")}\n</scenes>${taken.length ? `\n\n이미 사진이 들어간 문장: ${taken.join(", ")}` : ""}` }];
    for (const [k, p] of fresh.entries()) {
      try {
        const jpg = await sharp(await loadFile(p.filePath)).rotate().resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
        content.push({ type: "text", text: `[P${k + 1}]${p.note ? ` 고객 설명: ${p.note}` : ""}` });
        content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpg.toString("base64") } });
      } catch {
        content.push({ type: "text", text: `[P${k + 1}] (사진을 열 수 없음)${p.note ? ` 고객 설명: ${p.note}` : ""}` });
      }
    }
    content.push({ type: "text", text: "사진 P1부터 하나씩, 나올 문장(S번호)을 골라 주세요." });
    try {
      const res = await new Anthropic().beta.messages.parse({
        model: claudeModel(),
        max_tokens: 8000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium", format: betaZodOutputFormat(PlaceSchema) },
        system: PLACE_SYSTEM,
        messages: [{ role: "user", content }],
      });
      await db.job
        .create({ data: { projectId, type: "broll_place", key, status: res.parsed_output ? "done" : "fallback", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens } })
        .catch(() => {});
      picks = res.parsed_output?.photos ?? [];
    } catch (error) {
      await db.job.create({ data: { projectId, type: "broll_place", key, status: "failed", model: claudeModel(), error: describeError(error) } }).catch(() => {});
    }
  }
  try {
    const want = fresh.map((p, k) => {
      const pick = picks.find((x) => x.photo.trim().toUpperCase() === `P${k + 1}`);
      const ref = pick?.sentence ? refs.find((x) => x.ref === pick.sentence!.trim().toUpperCase()) : undefined;
      return { p, ref, why: pick?.why?.trim() || null };
    });
    // lay the new ones together with the pictures already placed (those keep their place)
    const { laid } = layBroll(
      [...placedNow.map((r) => ({ id: r.id, sceneId: r.sceneId, sentence: r.sentence })), ...want.filter((w) => w.ref).map((w) => ({ id: `new:${w.p.id}`, sceneId: w.ref!.sceneId, sentence: w.ref!.sentence }))],
      times,
      total,
    );
    let placed = 0;
    for (const w of want) {
      // another placement (a second upload) may have taken this photo meanwhile
      if (await db.broll.findFirst({ where: { scenarioId: sc.id, showingId: w.p.id } })) continue;
      const ok = w.ref && laid.some((l) => l.id === `new:${w.p.id}`);
      await db.broll.create({
        data: { projectId, scenarioId: sc.id, kind: "photo", showingId: w.p.id, sceneId: ok ? w.ref!.sceneId : null, sentence: ok ? w.ref!.sentence : null, status: ok ? "placed" : "unplaced", by: "ai", why: w.why },
      });
      if (ok) placed++;
    }
    await logEvent(projectId, "broll_placed", { photos: fresh.length, placed });
    return placed;
  } catch (error) {
    console.warn(`[broll] ${projectId}: could not keep the places: ${describeError(error)}`);
    return 0;
  }
}

/** the customer moves a picture to another sentence (or puts back one taken out): refused if it does not fit the rules */
export async function movePicture(projectId: string, brollId: string, sceneId: string, sentence: number): Promise<{ error?: string }> {
  const sc = await scenarioOf(projectId);
  const row = await db.broll.findFirst({ where: { id: brollId, projectId } });
  if (!sc || !row) return { error: "사진을 찾지 못했어요. 화면을 새로 열어 주세요." };
  const { times } = await storyTimes(projectId, sc.scenes);
  const total = timesTotal(times);
  const others = await db.broll.findMany({ where: { projectId, scenarioId: sc.id, status: "placed", id: { not: brollId } } });
  const { laid, left } = layBroll([...others.map((r) => ({ id: r.id, sceneId: r.sceneId, sentence: r.sentence })), { id: brollId, sceneId, sentence }], times, total);
  if (!laid.some((l) => l.id === brollId)) {
    const why = left.find((l) => l.id === brollId)?.why;
    return {
      error:
        why === "scene" ? "첫 장면과 끝 장면에는 사진을 넣지 않아요. 다른 문장을 골라 주세요."
        : why === "close" ? "다른 사진과 너무 가까워요. 조금 떨어진 문장을 골라 주세요."
        : why === "many" ? `이 영상에는 사진을 ${Math.floor(total / BROLL.everySec)}장까지 넣을 수 있어요. 다른 사진을 하나 빼 주세요.`
        : "그 문장을 찾지 못했어요. 다시 골라 주세요.",
    };
  }
  await db.broll.update({ where: { id: brollId }, data: { sceneId, sentence, status: "placed", by: "customer" } });
  await logEvent(projectId, "broll_moved", { brollId, sceneId, sentence });
  return {};
}

/** the customer takes a picture out (it stays listed, to put back) */
export async function removePicture(projectId: string, brollId: string) {
  const n = await db.broll.updateMany({ where: { id: brollId, projectId }, data: { status: "removed", by: "customer" } });
  if (n.count) await logEvent(projectId, "broll_removed", { brollId });
  return n.count > 0;
}

/**
 * C4b (DEC-049 4, design §4-1): where the customer's photos are too few, AI pictures — 1 a minute in all (rounded,
 * at least 1: 3 minutes → 3); the photos count first and the AI fills only what is missing. Claude picks, once per
 * story, sentences that can be drawn the same for anyone (things, food, scenery, light, weather, seasons — never a
 * person, nor what only the customer knows: their house, their mother, that shop) and writes each picture's words,
 * in its scene's light. Those are candidates; which ones go in is decided by the code against the photos of the
 * moment (the page shows it, the approval fixes it). The PC draws them after the approval (aiGen kind "broll").
 */
export const AI_BROLL = {
  /** one picture in all for every this many seconds */
  perSec: 60,
  /** Claude is asked for this many more candidates than the most that could be wanted (in case photos take places) */
  extra: 3,
} as const;
export const brollWanted = (total: number) => Math.max(1, Math.round(total / AI_BROLL.perSec));

type Cand = Placed & { rank: number | null };

/**
 * Which AI candidates go in with these photos: brollWanted less the photos laid, in Claude's order (its first ones are
 * meant as the set, the rest as spares), never pushing a photo (or a picture already taken) out; first only ones a
 * third of an even share apart from every other picture, then any that fit.
 */
export function chooseAi(photos: Placed[], cands: Cand[], times: SceneTime[], total: number) {
  const base = layBroll(photos, times, total);
  const need = Math.max(0, brollWanted(total) - base.laid.length);
  const chosen: Cand[] = [];
  if (need) {
    const keep = base.laid.map((l) => l.id);
    const ordered = [...cands].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
    const gap = total / (base.laid.length + need + 1) / 3;
    for (const strict of [true, false]) {
      for (const c of ordered) {
        if (chosen.length >= need) break;
        if (chosen.includes(c)) continue;
        const trial = layBroll([...photos, ...chosen, c], times, total);
        const ids = new Set(trial.laid.map((l) => l.id));
        if (!ids.has(c.id) || keep.some((id) => !ids.has(id)) || chosen.some((x) => !ids.has(x.id))) continue;
        const me = trial.laid.find((l) => l.id === c.id)!;
        if (strict && trial.laid.some((l) => l.id !== c.id && Math.abs(l.at - me.at) < gap)) continue;
        chosen.push(c);
      }
    }
  }
  const all = layBroll([...photos, ...chosen], times, total);
  return { need, chosen: all.laid.filter((l) => chosen.some((c) => c.id === l.id)) };
}

/** the AI pictures that would go in now (for the page) — or, with `fix`, the ones that go in (the approval) */
export async function aiBrollNow(projectId: string, opts: { fix?: boolean; times?: SceneTime[] } = {}) {
  const sc = await scenarioOf(projectId);
  if (!sc) return { need: 0, chosen: [], candidates: 0 };
  const times = opts.times ?? (await storyTimes(projectId, sc.scenes)).times;
  const total = timesTotal(times);
  const rows = await db.broll.findMany({ where: { projectId, scenarioId: sc.id, status: { in: ["placed", "candidate"] } } });
  const photos = rows.filter((r) => r.kind === "photo" && r.status === "placed").map((r) => ({ id: r.id, sceneId: r.sceneId, sentence: r.sentence }));
  const ais = rows.filter((r) => r.kind === "ai");
  const { need, chosen } = chooseAi(photos, ais.map((r) => ({ id: r.id, sceneId: r.sceneId, sentence: r.sentence, rank: r.rank })), times, total);
  if (opts.fix) {
    const ids = chosen.map((c) => c.id);
    await db.broll.updateMany({ where: { id: { in: ids } }, data: { status: "placed" } });
    await db.broll.updateMany({ where: { id: { in: ais.map((r) => r.id).filter((id) => !ids.includes(id)) } }, data: { status: "candidate" } });
  }
  return { need, candidates: ais.length, chosen: chosen.map((c) => ({ ...c, row: ais.find((r) => r.id === c.id)! })) };
}

const AiSchema = z.object({
  pictures: z.array(z.object({ sentence: z.string(), label: z.string(), prompt: z.string(), why: z.string() })),
});

export const AI_PICK_SYSTEM = `당신은 SayAndKeep의 영상 편집자입니다. 고객(주로 어르신)이 자기 이야기를 직접 읽는 영상에서, 고객 사진이 모자란 곳을 AI 그림으로 채웁니다. 그림은 그 문장이 들릴 때 몇 초 동안 화면 가득 나옵니다.

할 일: 그림으로 보여 줄 문장을 좋은 것부터 차례로 고르고, 문장마다 그림 AI에게 줄 영어 문장을 씁니다.

고르는 문장
- 낭독에 나온, 누구에게나 같은 모습인 것: 물건, 음식, 풍경, 빛, 날씨, 계절 (커피 잔, 새벽 창, 산 위의 해, 눈 내리는 길, 바닷가 파도).
- 고르지 않는 것: 사람이 보여야 하는 문장(얼굴, 뒷모습, 손, 그림자 모두), 고객만 아는 것(우리 집, 어머니, 그 가게, 그 공항, 고향 마을처럼 실제 모습이 따로 있는 것), 생각이나 느낌만 있는 문장, 글자가 있어야 하는 것(간판, 편지 글씨).
- 그릴 만한 문장이 모자라면 적게 고릅니다. 억지로 채우지 않습니다. 하나도 없으면 빈 목록입니다.
- "(그림 넣지 않음)"이라고 적힌 장면의 문장과 이미 사진이 들어간 문장은 고르지 않습니다.
- 목록의 앞쪽(요청에 적힌 수만큼)이 그대로 영상에 들어갑니다. 그 묶음은 서로 다른 모습으로(해돋이를 두 번 넣지 않음) 이야기의 앞, 가운데, 뒤에 고르게 퍼지게 고릅니다. 같은 문장이 여러 번 나오면 한 번만 고릅니다.
- 그 뒤의 것은 고객 사진이 자리를 차지할 때 대신 쓰는 예비입니다. 예비도 앞의 것과 다른 모습으로 고릅니다.

sentence — 문장 번호 (예: "S7").

label — 고객에게 보여 줄 한국어 짧은 이름, 20자 안 (예: "창가의 김 오르는 커피 잔"). 외래어와 이모지를 쓰지 않습니다.

prompt — 영어 한 단락, 사진처럼 보이는 실제 장면.
- 구도(예: "Close view of a coffee cup on a windowsill:", "Wide landscape view:"), 장소, 계절, 시간, 빛, 물건(3개 이하)을 구체적으로. 문장에 없는 사건이나 물건을 보태지 않습니다.
- 그 장면의 배경 분위기(새벽, 비, 노을 등)와 빛, 시간대를 맞춥니다.
- 사람, 얼굴, 손, 실루엣을 넣지 않습니다. people, person, figure, man, woman 같은 말을 쓰지 않고 "deserted, empty, quiet"를 씁니다. "No people"이라고 쓰지 않습니다(오히려 사람이 생김).
- 글자와 간판 글씨를 그리지 않습니다.

why — 고른 까닭 한 문장 (관리자가 봄). 외래어와 이모지를 쓰지 않습니다.`;

/**
 * Claude picks the candidates for the AI pictures (once per story: with candidates already there, nothing is done).
 * Never throws; returns how many candidates there are.
 */
export async function planAiBroll(projectId: string) {
  const sc = await scenarioOf(projectId);
  if (!sc) return 0;
  const have = await db.broll.count({ where: { projectId, scenarioId: sc.id, kind: "ai" } });
  if (have || !hasClaudeCredentials()) return have;
  // Claude already looked and found nothing drawable: don't ask again at approval
  const looked = await db.job.count({ where: { projectId, type: "broll_ai_plan", status: "done", key: { startsWith: `broll_ai_plan:${sc.id}:` } } });
  if (looked) return 0;
  // one at a time (the photo page holds its button meanwhile, aiPlanning): never two sets of candidates
  if (await aiPlanning(projectId)) return 0;
  await logEvent(projectId, "broll_ai_planning");
  const { times } = await storyTimes(projectId, sc.scenes);
  const total = timesTotal(times);
  const { firstNo, lastNo, cap } = layBroll([], times, total);
  const ask = Math.min(cap, brollWanted(total) + AI_BROLL.extra);
  if (ask <= 0) return 0;
  const { readMoodPlan, DEFAULT_MOOD, MOOD_LABEL } = await import("./mood");
  const plan = readMoodPlan(sc.mood) ?? { main: DEFAULT_MOOD, changes: [] };
  let mood = plan.main;
  const refs: { ref: string; sceneId: string; sentence: number; sceneNo: number }[] = [];
  const lines = times.map((t, i) => {
    mood = plan.changes.find((c) => c.sceneId === t.sceneId)?.mood ?? mood;
    if (t.title || !t.text) return `[장면 ${i + 1}] (글자 화면)`;
    const ss = sentencesOf(t.text).map((s, k) => {
      const ref = `S${refs.length + 1}`;
      refs.push({ ref, sceneId: t.sceneId, sentence: k, sceneNo: i });
      return `  ${ref}: ${s}`;
    });
    return `[장면 ${i + 1} · 배경 분위기: ${MOOD_LABEL[mood].split(" — ")[0]}]${i === firstNo || i === lastNo ? " (그림 넣지 않음)" : ""}\n${ss.join("\n")}`;
  });
  const photos = await db.broll.findMany({ where: { projectId, scenarioId: sc.id, kind: "photo", status: "placed" } });
  const taken = photos.map((r) => refs.find((x) => x.sceneId === r.sceneId && x.sentence === r.sentence)?.ref).filter(Boolean);
  const key = `broll_ai_plan:${sc.id}:${Date.now()}`;
  try {
    const res = await new Anthropic().beta.messages.parse({
      model: claudeModel(),
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(AiSchema) },
      system: AI_PICK_SYSTEM,
      messages: [
        {
          role: "user",
          content: `<scenes>\n${lines.join("\n")}\n</scenes>${taken.length ? `\n\n이미 사진이 들어간 문장: ${taken.join(", ")}` : ""}\n\n그림으로 보여 줄 문장을 좋은 것부터 최대 ${ask}개 골라 주세요. 앞의 ${Math.min(ask, brollWanted(total))}개가 영상에 들어가고, 나머지는 예비입니다.`,
        },
      ],
    });
    await db.job
      .create({ data: { projectId, type: "broll_ai_plan", key, status: res.parsed_output ? "done" : "fallback", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens } })
      .catch(() => {});
    const { talkPrompt } = await import("./talking");
    const seen = new Set<string>();
    let rank = 0;
    for (const p of res.parsed_output?.pictures ?? []) {
      const ref = refs.find((x) => x.ref === p.sentence.trim().toUpperCase());
      if (!ref || ref.sceneNo === firstNo || ref.sceneNo === lastNo || seen.has(ref.ref) || !p.prompt.trim() || rank >= ask) continue;
      seen.add(ref.ref);
      await db.broll.create({
        data: {
          projectId, scenarioId: sc.id, kind: "ai", sceneId: ref.sceneId, sentence: ref.sentence, status: "candidate", by: "ai",
          rank: ++rank, label: p.label.trim().slice(0, 40), prompt: talkPrompt(p.prompt), why: p.why.trim() || null,
        },
      });
    }
    await logEvent(projectId, "broll_ai_planned", { asked: ask, candidates: rank });
    return rank;
  } catch (error) {
    await db.job.create({ data: { projectId, type: "broll_ai_plan", key, status: "failed", model: claudeModel(), error: describeError(error) } }).catch(() => {});
    await logEvent(projectId, "broll_ai_plan_failed").catch(() => {});
    return 0;
  }
}

/** Claude is choosing the AI pictures right now (started in the last 2 minutes, no candidates yet) */
export async function aiPlanning(projectId: string) {
  const since = new Date(Date.now() - 2 * 60 * 1000);
  const ev = await db.event.findFirst({ where: { projectId, type: "broll_ai_planning", createdAt: { gt: since } }, orderBy: { createdAt: "desc" } });
  if (!ev) return false;
  const done = await db.event.count({ where: { projectId, type: { in: ["broll_ai_planned", "broll_ai_plan_failed"] }, createdAt: { gte: ev.createdAt } } });
  return done === 0;
}

/** After the approval: the AI pictures that go in, each drawn on the PC (aiGen kind "broll"). Returns the jobs queued. */
export async function queueAiBroll(projectId: string) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { aiProvider: true } });
  if (p.aiProvider !== "comfyui") return 0;
  const sc = await scenarioOf(projectId);
  if (!sc) return 0;
  const rows = await db.broll.findMany({ where: { projectId, scenarioId: sc.id, kind: "ai", status: "placed", filePath: null, sceneId: { not: null } } });
  const { ACTIVE } = await import("./aiGen");
  const running = await db.aiJob.findMany({ where: { projectId, kind: "broll", step: { in: ACTIVE } }, select: { edit: true } });
  let n = 0;
  for (const r of rows) {
    if (!r.prompt || running.some((j) => (j.edit as { broll?: string } | null)?.broll === r.id)) continue;
    await db.aiJob.create({
      data: { projectId, sceneId: r.sceneId!, provider: "comfyui", kind: "broll", step: "wake", prompt: r.prompt, edit: { broll: r.id }, seed: Math.floor(Math.random() * 2 ** 31) },
    });
    n++;
  }
  if (n) await logEvent(projectId, "broll_ai_queued", { pictures: n });
  return n;
}

/**
 * The pictures in the latest video (its broll_rendered, from that render) that are still in — for the customer's
 * 영상 확인, where each one can be taken out (free: the video is only put together again, design §4-1).
 */
export async function brollInVideo(projectId: string) {
  const renders = await db.event.findMany({ where: { projectId, type: "video_rendered" }, orderBy: { createdAt: "desc" }, take: 2, select: { createdAt: true } });
  if (!renders.length) return [];
  const ev = await db.event.findFirst({
    where: { projectId, type: "broll_rendered", createdAt: { lte: renders[0].createdAt, ...(renders[1] ? { gt: renders[1].createdAt } : {}) } },
    orderBy: { createdAt: "desc" },
  });
  const pics = ((ev?.detail as { pictures?: { id?: string; at: number; dur: number }[] } | null)?.pictures ?? []).filter((p): p is { id: string; at: number; dur: number } => Boolean(p.id));
  if (!pics.length) return [];
  const rows = await db.broll.findMany({ where: { id: { in: pics.map((p) => p.id) }, projectId, status: "placed" } });
  return pics.flatMap((p) => {
    const row = rows.find((r) => r.id === p.id);
    return row ? [{ row, at: p.at, dur: p.dur }] : [];
  });
}
