import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "../db";
import { claudeModel } from "../ai";
import { logClaude } from "../cost";
import { asAsk, moodName, planSec, timeOrder, type ClipAsk, type Plan, type Shot } from "./common";
import { cleanSpeech, type Look } from "./look";
import { asPick, piecesOf } from "./hearts";
import { CLIPS_MAX_SEC } from "../price";
import { breaks, candidates, candSec, choose, EDIT_RULES, shareBase, KIND_NAME, statsOf, type Cand, type ClipIn, type Segment } from "./rules";

/**
 * 5절 편집표 — RULES v1 (DEC-052, 2026-12-10): "선별이 80%".
 *   1. the program chooses (rules.ts): rejects out, scores, limits per kind, every day and place, at most 2 per file,
 *      near-duplicates once; DEC-053: the customer's hearts first, then 4+ by score up to ~80 % of the length (a maximum)
 *   2. Claude groups the chosen pieces into chapters (names are for the edit check only, never on the video),
 *      may drop pieces and may take spares only for what the customer asked for; it never cuts or orders
 *   3. the program checks the plan against the rules, asks Claude once more if it broke one, then fixes what is left
 * The ORDER is always the shooting time (DEC-050); only the customer changes it.
 * revisePlan: 6절 한 줄 요청 — from all usable pieces (the customer's words outrank the score floor).
 */
type ClipRow = { id: string; kind: string; name: string; durationSec: number | null; shotAt: Date | null; order: number; look: unknown; timeSource: string | null; place: string | null; pick?: unknown };

/** Clips in shooting-time order (no time → upload order, placed after the one uploaded just before it). */
export function inTimeOrder<T extends { shotAt: Date | null; order: number }>(clips: T[]): T[] {
  const withT = clips.filter((c) => c.shotAt).sort((a, b) => a.shotAt!.getTime() - b.shotAt!.getTime());
  const out = [...withT];
  for (const c of clips.filter((x) => !x.shotAt).sort((a, b) => a.order - b.order)) {
    const before = out.findLastIndex((x) => x.order < c.order);
    out.splice(before + 1, 0, c);
  }
  return out;
}

/** A look made before RULES v1 (frames / moments / skip) → segments, so an older story can still be planned. */
function segmentsOf(l: Look, c: ClipRow): Segment[] {
  if (l.segments?.length) return l.segments;
  if (c.kind === "photo") {
    const f = l.frames?.[0];
    return f ? [{ start: 0, end: 5, what: f.what, kind: "scenery", reject: f.quality === 0 ? "blur" : "", people: 0, place: Math.min(3, f.interest), quality: Math.min(2, f.quality), novelty: 1 }] : [];
  }
  return (l.frames ?? []).map((f) => ({
    start: f.t,
    end: Math.min(f.t + 4, c.durationSec ?? f.t + 4),
    what: f.what,
    kind: "scenery" as const,
    reject: f.quality === 0 || (l.skip ?? []).some((s) => s.start <= f.t && s.end > f.t) ? ("blur" as const) : ("" as const),
    people: 0,
    place: Math.min(3, f.interest),
    quality: Math.min(2, f.quality),
    novelty: 1,
  }));
}

/** Every clip with its time (clips without one: the one before + 1 s) and day number, in the customer's time zone. */
export function clipsIn(clips: ClipRow[], tz: string): ClipIn[] {
  const ordered = inTimeOrder(clips);
  const at = new Map<string, number>();
  let last = ordered.find((c) => c.shotAt)?.shotAt?.getTime() ?? Date.UTC(2000, 0, 1);
  for (const c of ordered) {
    const t = c.shotAt ? c.shotAt.getTime() : last + 1000;
    at.set(c.id, t);
    last = t + (c.durationSec ?? 4) * 1000;
  }
  const dayOf = (ms: number) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: tz });
  const days = [...new Set(ordered.map((c) => dayOf(at.get(c.id)!)))];
  return ordered.map((c) => {
    const l = (c.look ?? {}) as Look;
    return {
      id: c.id,
      name: c.name,
      kind: c.kind,
      durationSec: c.durationSec,
      at: at.get(c.id)!,
      day: days.indexOf(dayOf(at.get(c.id)!)) + 1,
      place: c.place ?? "",
      segments: segmentsOf(l, c),
      bigFace: l.bigFace ?? [],
      speech: cleanSpeech({ segments: l.speech ?? [] }),
      picked: piecesOf(asPick(c.pick), c.durationSec, c.kind === "photo"),
    };
  });
}

/** The one title (RULES 4-4): only the customer's words and the month — "플로리다 · 2026년 1월". */
export function titleOf(ask: ClipAsk, firstAt: number | undefined, tz: string) {
  const where = ask.where.trim().slice(0, 30);
  if (!firstAt || new Date(firstAt).getUTCFullYear() < 2001) return where;
  const [y, m] = new Date(firstAt).toLocaleDateString("sv-SE", { timeZone: tz }).split("-").map(Number);
  return `${where} · ${y}년 ${m}월`;
}

const SYSTEM = `당신은 가족 여행·행사 영상 편집자입니다. 프로그램이 규칙(점수·종류 한도·날마다 골고루·한 파일 2토막)으로 이미 토막을 골라 두었습니다. 당신은 고른 토막을 장(chapter)으로 묶고, 꼭 필요할 때만 빼거나 예비 토막으로 바꿉니다.
원칙:
1. 순서는 찍은 시간 순서입니다(프로그램이 맞춤). 토막의 시작·끝은 프로그램이 정했으니 바꾸지 않습니다.
2. 고른 토막은 대부분 그대로 씁니다. 빼는 것은: 고객이 "빼 줄 것"이라고 한 것, 바로 앞 토막과 거의 같은 그림, 같은 종류(사람 말고)가 3번 연달아 나오는 곳의 가운데.
3. 예비 토막(spare 목록)은 고객이 "꼭 넣을 것"이라고 한 장면이 고른 토막에 없을 때만 씁니다. 길이를 채우려고 넣지 않습니다. 좋은 장면이 모자라면 영상이 짧아져도 됩니다.
4. 첫 장면은 출발이나 도착을 알리는 좋은 장면, 마지막 장면은 사람이 나오는 따뜻한 장면이나 가장 멋진 풍경이 되게(약하면 빼서 다음 토막이 처음·끝이 되게).
5. 장은 날짜와 장소로 2~8개. 장 이름은 짧게(예: "1일째 · 바닷가"). 장 이름은 고객의 편집 확인 화면에만 쓰고 영상에는 나오지 않습니다. 장소 이름은 설명에 근거가 있을 때만.
6. 장마다 spare에 그 장의 예비 토막 0~4개(고객이 장면을 뺄 때 채우는 데 씀).
7. sound: 사람이 말하거나 웃는 토막("말 있음")은 "original", 나머지는 "music".
8. 사람 이름·관계·사람 수·장소를 지어내지 않습니다.
9. 고객이 순서를 바꿔 달라고 한 곳이 있으면 chapterOrder "customer"로 장 순서를 정하고 notes에 적습니다.
10. "❤ 고객이 고름" 토막은 고객이 직접 시작과 끝을 정한 장면입니다. 흔들리거나 점수가 낮아 보여도 절대 빼지 않습니다(빼도 프로그램이 다시 넣습니다).`;

const ShotSchema = z.object({ c: z.string().describe("토막 번호 c01… 또는 지금 편집표의 s1…"), sound: z.enum(["original", "music"]) });
const PlanSchema = z.object({
  chapters: z.array(z.object({ label: z.string(), shots: z.array(ShotSchema), spare: z.array(z.string()) })),
  chapterOrder: z.enum(["time", "customer"]),
  dropped: z.array(z.object({ c: z.string(), why: z.string() })),
  notes: z.string(),
});
const ReviseSchema = PlanSchema.extend({ changes: z.string().describe("무엇을 바꿨는지 고객에게 보여 줄 한두 문장 (쉬운 한국어)") });
type RawPlan = z.infer<typeof PlanSchema>;

function askText(ask: ClipAsk) {
  return JSON.stringify(
    {
      어디: ask.where,
      누구와: [ask.who, ask.whoNote].filter(Boolean).join(" · "),
      최대길이초: ask.lengthSec,
      느낌: moodName(ask.mood),
      꼭넣을것: ask.must || "",
      빼줄것: ask.avoid || "",
      순서: ask.order === "customer" ? `바꾸고 싶음: ${ask.orderNote ?? ""}` : "찍은 순서대로",
      얼굴크게나오면안되는분: ask.faces || "",
    },
    null,
    1,
  );
}

const line = (c: Cand, tz: string) => {
  const hm = new Date(c.at).toLocaleTimeString("ko-KR", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
  return `${c.heart ? "❤ 고객이 고름 · " : ""}${c.key} · ${c.day}일째 ${hm} · ${c.photo ? "사진" : `${candSec(c).toFixed(1)}초`} · ${KIND_NAME[c.kind]} · ${c.score}점 · ${c.place || "장소 모름"} · ${c.what}${c.said ? ` · 말 있음: "${c.said.slice(0, 80)}"` : ""}`;
};

async function material(projectId: string) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const ask = asAsk(p.clipAsk);
  if (!ask) throw new Error("no answers");
  const clips = await db.clip.findMany({ where: { projectId, status: "ready" } });
  if (!clips.length) throw new Error("no clip was looked at");
  const tz = ask.tz || process.env.CLIPS_TZ || "America/New_York";
  const ins = clipsIn(clips, tz);
  const { all, rejected } = candidates(ins, { noBigFace: Boolean(ask.faces?.trim()) });
  const clipSec = new Map(clips.map((c) => [c.id, c.durationSec ?? 0]));
  return { ask, tz, all, rejected, clipSec, firstAt: ins[0]?.at };
}

/** The program's part alone (no AI): what the rules choose for a story — used by makePlan and scripts/clips-rules.ts. */
export async function ruleChoice(projectId: string) {
  const m = await material(projectId);
  return { ...m, ...choose(m.all, m.clipSec, m.ask.lengthSec) };
}

type Maker = { n: number };
const toShot = (c: Cand, sound: "original" | "music", mk: Maker): Shot => ({
  id: `s${++mk.n}`,
  clip: c.clip,
  in: c.in,
  out: c.out,
  sound: c.photo ? "music" : sound,
  why: c.what,
  at: new Date(c.at).toISOString(),
  photo: c.photo || undefined,
  kind: c.kind,
  score: c.score,
  day: c.day,
  heart: c.heart || undefined,
});

/** Claude's answer → a plan: only known pieces, each once, time order (DEC-050). Old shots ("s3") are kept as they were. */
function settle(raw: RawPlan, byKey: Map<string, Cand>, old: Map<string, Shot>, ask: ClipAsk, title: string, maxSec: number): Plan {
  const mk: Maker = { n: Math.max(0, ...[...old.values()].map((s) => Number(s.id.slice(1)) || 0)) };
  const used = new Set<string>();
  const pick = (k: string, sound: "original" | "music"): Shot | null => {
    const key = k.trim().toLowerCase();
    if (used.has(key)) return null;
    const o = old.get(key);
    if (o) {
      used.add(key);
      return { ...o, sound: o.photo ? "music" : sound };
    }
    const c = byKey.get(key) ?? byKey.get(key.replace(/^c(\d)$/, "c0$1"));
    if (!c || used.has(c.key)) return null;
    used.add(c.key);
    return toShot(c, sound, mk);
  };
  const plan: Plan = {
    title,
    chapters: raw.chapters
      .map((ch) => ({
        label: ch.label,
        shots: ch.shots.map((s) => pick(s.c, s.sound)).filter((x): x is Shot => !!x),
        spare: ch.spare.map((k) => pick(k, "music")).filter((x): x is Shot => !!x),
      }))
      .filter((ch) => ch.shots.length),
    order: ask.order === "customer" && raw.chapterOrder === "customer" ? "customer" : "time",
    orderNote: ask.order === "customer" ? ask.orderNote : undefined,
    mood: ask.mood ?? "calm",
    totalSec: 0,
    notes: raw.notes,
    maxSec,
  };
  // DEC-053: a heart Claude left out goes back in, into the chapter of the shot just before it in time
  for (const c of byKey.values()) {
    if (!c.heart || used.has(c.key) || !plan.chapters.length) continue;
    used.add(c.key);
    const s = toShot(c, c.talk ? "original" : "music", mk);
    const before = plan.chapters.findLast((ch) => ch.shots.some((x) => new Date(x.at).getTime() <= c.at)) ?? plan.chapters[0];
    before.shots.push(s);
  }
  return timeOrder(plan);
}

const flat = (p: Plan) => p.chapters.flatMap((c) => c.shots);

/** RULES 6절: what still breaks the rules after the re-ask — the program drops the breaking shot. */
export function enforce(plan: Plan, clipSec: Map<string, number>) {
  const R = EDIT_RULES;
  const drop = (s: Shot) => {
    if (s.heart) return; // DEC-053: the customer's hearts stay, whatever the rules say
    for (const c of plan.chapters) {
      const i = c.shots.indexOf(s);
      if (i >= 0) c.shots.splice(i, 1);
    }
  };
  for (const s of flat(plan)) if ((s.score ?? 10) < R.minScore) drop(s);
  const per = new Map<string, Shot[]>();
  for (const s of flat(plan)) if (!s.heart) per.set(s.clip, [...(per.get(s.clip) ?? []), s]);
  for (const [clip, list] of per) {
    const max = (clipSec.get(clip) ?? 0) >= R.longFileSec ? R.perFileMaxLong : R.perFileMax;
    for (const s of [...list].sort((a, b) => (a.score ?? 0) - (b.score ?? 0)).slice(0, Math.max(0, list.length - max))) drop(s);
  }
  for (let guard = 0; guard < 50; guard++) {
    const all = flat(plan);
    const i = all.findIndex((s, k) => k >= 2 && s.kind && !R.runExempt.includes(s.kind) && all[k - 1].kind === s.kind && all[k - 2].kind === s.kind);
    if (i < 0) break;
    drop(all[i - 1]);
  }
  for (const [k, share] of [["travel", R.travelMaxShare], ["scenery", R.sceneryMaxShare]] as const) {
    for (let guard = 0; guard < 50; guard++) {
      const all = flat(plan);
      const total = shareBase(all.reduce((n, s) => n + s.out - s.in, 0), plan.maxSec ?? 0);
      const mine = all.filter((s) => s.kind === k && !s.heart);
      if (!mine.length || mine.reduce((n, s) => n + s.out - s.in, 0) <= share * total + 0.01) break;
      drop(mine.sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0]);
    }
  }
  // a weak first or last shot goes when there is enough left
  for (let guard = 0; guard < 3; guard++) {
    const all = flat(plan);
    // only when the next one in is better (a weak edge that the rest cannot improve stays)
    const strong = (s?: Shot) => !!s && (s.heart || ((s.score ?? 0) >= R.edgeScore && s.kind !== "travel"));
    if (all.length > 3 && !strong(all[0]) && strong(all[1])) drop(all[0]);
    const now = flat(plan);
    if (now.length > 3 && !strong(now.at(-1)) && strong(now.at(-2))) drop(now.at(-1)!);
  }
  plan.chapters = plan.chapters.filter((c) => c.shots.length);
  return timeOrder(plan);
}

async function callClaude<T extends z.ZodTypeAny>(projectId: string, type: string, schema: T, user: string): Promise<z.infer<T>> {
  const res = await new Anthropic().beta.messages
    .stream({
      model: claudeModel(),
      max_tokens: 32000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: "medium", format: betaZodOutputFormat(schema) },
      system: SYSTEM,
      messages: [{ role: "user", content: user }],
    })
    .finalMessage();
  await logClaude(projectId, type, res);
  if (res.stop_reason === "refusal" || !res.parsed_output) throw new Error(`plan ${res.stop_reason}`);
  return res.parsed_output as z.infer<T>;
}

function finish(plan: Plan, maxSec: number, clipSec: Map<string, number>) {
  const all = flat(plan);
  plan.stats = statsOf(all);
  plan.breaks = breaks(all, maxSec, clipSec);
  plan.short = EDIT_RULES.shorterWhenThin && planSec(plan) < maxSec * 0.85;
  return plan;
}

/** The first plan → EditPlan v1 (status "draft"; the render makes it "shown"). */
export async function makePlan(projectId: string) {
  const m = await material(projectId);
  const maxSec = m.ask.lengthSec;
  const { chosen, spare } = choose(m.all, m.clipSec, maxSec);
  if (!chosen.length) throw new Error(`no usable piece (${m.all.length} pieces, ${m.rejected.length} rejected)`);
  const byKey = new Map([...chosen, ...spare].map((c) => [c.key, c]));
  const title = titleOf(m.ask, m.firstAt, m.tz);
  const base =
    `고객 답:\n${askText(m.ask)}\n\n영상 제목(고정): ${title}\n\n` +
    `프로그램이 고른 토막 (${chosen.length}개, 합계 ${Math.round(chosen.reduce((n, c) => n + candSec(c), 0))}초, 최대 ${maxSec}초):\n${chosen.map((c) => line(c, m.tz)).join("\n")}\n\n` +
    `예비 토막 (spare, 꼭 필요할 때만):\n${spare.map((c) => line(c, m.tz)).join("\n") || "(없음)"}`;
  let raw = await callClaude(projectId, "clips_plan", PlanSchema, base);
  let plan = settle(raw, byKey, new Map(), m.ask, title, maxSec);
  const broke = breaks(flat(plan), maxSec, m.clipSec);
  if (broke.length) {
    // RULES 6절: one more try with what broke, then the program fixes the rest
    raw = await callClaude(projectId, "clips_plan_check", PlanSchema, `${base}\n\n앞서 만든 편집표가 규칙을 어겼습니다: ${broke.join(" / ")}\n고친 편집표를 다시 주세요.\n앞서 만든 편집표: ${JSON.stringify(raw.chapters)}`);
    plan = settle(raw, byKey, new Map(), m.ask, title, maxSec);
  }
  plan = finish(enforce(plan, m.clipSec), maxSec, m.clipSec);
  if (!plan.chapters.length) throw new Error("empty plan");
  plan.notes = [plan.notes, `규칙: 후보 ${m.all.length}개 · 버림 ${m.rejected.length}개 · 고름 ${chosen.length}개`].filter(Boolean).join(" · ");
  const last = await db.editPlan.findFirst({ where: { projectId }, orderBy: { version: "desc" } });
  return db.editPlan.create({ data: { projectId, version: (last?.version ?? 0) + 1, json: plan as object, status: "draft", why: "처음 편집" } });
}

/** 6절 한 줄 요청: a new version from the customer's words. Returns the new row and the "what changed" line. */
export async function revisePlan(projectId: string, fromVersion: number, request: string) {
  const m = await material(projectId);
  const from = await db.editPlan.findUniqueOrThrow({ where: { projectId_version: { projectId, version: fromVersion } } });
  const cur = from.json as Plan;
  const maxSec = Math.max(cur.maxSec ?? m.ask.lengthSec, m.ask.lengthSec);
  // the customer's words outrank the score floor: every piece that was not rejected may be used
  const inPlan = new Set(cur.chapters.flatMap((c) => [...c.shots, ...c.spare]).map((s) => `${s.clip}@${s.in}`));
  const pool = m.all.filter((c) => !inPlan.has(`${c.clip}@${c.in}`));
  const byKey = new Map(pool.map((c) => [c.key, c]));
  const old = new Map(cur.chapters.flatMap((c) => [...c.shots, ...c.spare]).map((s) => [s.id, s]));
  const shotLine = (s: Shot) => `${s.id} · ${(s.out - s.in).toFixed(1)}초 · ${s.kind ? KIND_NAME[s.kind] : ""} · ${s.score ?? "?"}점 · ${s.sound} · ${s.why ?? ""}`;
  const user =
    `고객 답:\n${askText(m.ask)}\n\n지금 편집표 (장마다 shots / spare, 번호 s…):\n` +
    cur.chapters.map((c) => `## ${c.label}\n${c.shots.map(shotLine).join("\n")}\n예비: ${c.spare.map((s) => s.id).join(", ") || "없음"}`).join("\n") +
    `\n\n고객이 편집본을 보고 한 요청:\n"${request}"\n\n요청한 것만 바꾸고 나머지는 그대로 두세요. 지금 토막은 s 번호로, 새로 넣을 토막은 아래 c 번호로. 고객이 요청하면 점수가 낮은 토막도 쓸 수 있습니다. 길이는 고객이 말하지 않으면 지금 길이(${Math.round(planSec(cur))}초) 근처. 고객이 더 길게 원하면 늘려도 됩니다(값은 완성 길이로 받음), 최대 ${CLIPS_MAX_SEC}초.\n\n` +
    `쓸 수 있는 다른 토막:\n${pool.map((c) => line(c, m.tz)).join("\n")}`;
  const raw = await callClaude(projectId, "clips_revise", ReviseSchema, user);
  const ask = { ...m.ask, order: raw.chapterOrder === "customer" ? ("customer" as const) : m.ask.order, orderNote: raw.chapterOrder === "customer" ? request : m.ask.orderNote };
  // DEC-054: the customer may ask for a longer video (it is priced by the length), up to CLIPS_MAX_SEC
  const settled = settle(raw, byKey, old, ask, cur.title, maxSec);
  const plan = finish(settled, Math.min(CLIPS_MAX_SEC, Math.max(maxSec, planSec(settled))), m.clipSec);
  plan.voice = cur.voice;
  const last = await db.editPlan.findFirst({ where: { projectId }, orderBy: { version: "desc" } });
  return { row: await db.editPlan.create({ data: { projectId, version: (last?.version ?? 0) + 1, json: plan as object, status: "draft", why: `요청: ${request.slice(0, 200)} → ${raw.changes.slice(0, 300)}` } }), changes: raw.changes };
}

/** Days of the trip in the customer's time zone ("2026년 1월 10일 ~ 13일"). */
export function tripDates(plan: Plan, tz: string) {
  const all = plan.chapters.flatMap((c) => c.shots.map((s) => new Date(s.at))).sort((a, b) => a.getTime() - b.getTime());
  if (!all.length || all[0].getUTCFullYear() < 2001) return "";
  const f = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: tz }).split("-").map(Number);
  const [y0, m0, d0] = f(all[0]);
  const [y1, m1, d1] = f(all[all.length - 1]);
  if (y0 === y1 && m0 === m1) return d0 === d1 ? `${y0}년 ${m0}월 ${d0}일` : `${y0}년 ${m0}월 ${d0}일 ~ ${d1}일`;
  return `${y0}년 ${m0}월 ${d0}일 ~ ${y1 !== y0 ? `${y1}년 ` : ""}${m1}월 ${d1}일`;
}
