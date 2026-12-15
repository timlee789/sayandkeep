import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as keep/toVideo.test.ts). Nothing here calls an AI service: the writer is always given.
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("scenario.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { createHash } from "node:crypto";
import { db } from "./db";
import { norm } from "./draft";
import { claimScenario, estimateSec, fullTextSec, generateScenario, heardReport, missingSentences, putBackMissing, runScenarioChecks, SCENARIO_STALE_MS, staleScenarios, systemFor, writerContent, type SceneRow } from "./scenario";

type Opt = { steps7?: boolean; leaveOut?: string[]; voices?: string[]; max?: number; kind?: string; reader?: string; title?: string };
/** The material of a story, as material() makes it: one string per paragraph. */
function story(paragraphs: string[], o: Opt = {}) {
  return {
    p: paragraphs.map((text, i) => ({ ref: `P${i + 1}`, id: `p${i + 1}`, heading: "", text })),
    v: (o.voices ?? []).map((text, i) => ({ ref: `V${i + 1}`, id: `v${i + 1}`, text })),
    m: { s: [], unresolved: [], leaveOut: o.leaveOut ? [{ note: "빼 주세요", words: o.leaveOut }] : [] },
    project: { steps7: o.steps7 ?? true, videoKind: o.kind ?? "pictures", making: "v4", narrationVoice: o.reader ?? "typecast", targetSec: 180, aiVideoMax: 3 },
    maxPictures: o.max ?? 36,
  };
}
const scene = (narration: string, o: Partial<SceneRow> = {}): SceneRow => ({
  paragraphIds: ["p1"], narration, sound: "narration", originalTellingId: null, originalQuote: null, visual: `그림: ${narration.slice(0, 6)}`,
  method: "ai_image", showingIds: [], durationSec: Math.max(estimateSec(narration), 3), face: "none", ...o,
});
const card = (text: string) => scene("", { sound: "music", method: "title_card", visual: text, durationSec: 4 });
/** Everything heard, in order. */
const heard = (rows: SceneRow[]) => rows.map((r) => (r.sound === "original" ? r.originalQuote : r.narration)).filter(Boolean).join(" ");
const check = (rows: SceneRow[], sm: ReturnType<typeof story>, name: string, targetSec = 600) => runScenarioChecks(rows, sm, targetSec).find((c) => c.name === name);
const missing = (sm: ReturnType<typeof story>, rows: SceneRow[]) => missingSentences(sm.p, rows, sm.m.leaveOut.flatMap((x) => x.words));

const A = "어릴 때 우리 집은 바닷가에 있었어요.";
const B = "아버지는 새벽마다 배를 타고 나가셨어요.";
const C = "어머니는 마당에서 그물을 고치셨지요.";
const D = "저는 동생 손을 잡고 학교에 갔어요.";
const E = "그 길에는 해당화가 피어 있었습니다.";

/** 140 sentences of 25 syllables = 3,500 syllables, in paragraphs of 7. */
const LONG = Array.from({ length: 140 }, (_, i) => `${["가", "나", "다", "라", "마", "바", "사", "아", "자", "차"][i % 10]}${["고", "노", "도", "로", "모", "보", "소", "오", "조", "초", "코", "토", "포", "호"][Math.floor(i / 10)]}${"하".repeat(23)}.`);
const LONG_PARAS = Array.from({ length: 20 }, (_, i) => LONG.slice(i * 7, i * 7 + 7).join(" "));

test("a complete 3,500-syllable scenario passes every check", () => {
  const sm = story(LONG_PARAS);
  assert.equal(LONG.join("").replace(/[^가-힣]/g, "").length, 3500);
  const rows = [card("바닷가 마을"), ...Array.from({ length: 35 }, (_, i) => scene(LONG.slice(i * 4, i * 4 + 4).join(" "))), card("고맙습니다")];
  assert.ok(rows.filter((r) => r.method !== "title_card").length <= sm.maxPictures);
  const checks = runScenarioChecks(rows, sm, 600);
  assert.deepEqual(checks.filter((c) => !c.ok), []);
  assert.ok(checks.some((c) => c.name === "빠진 문장"));
  // nothing is added to a complete scenario
  assert.deepEqual(putBackMissing(rows, sm), rows);
});

test("the length check still stops a scenario padded far past its text", () => {
  const sm = story([`${A} ${B}`]);
  assert.equal(check([scene(`${A} ${B}`, { durationSec: 200 })], sm, "길이")?.ok, false);
});

test("one sentence missing is found, whatever the spacing and punctuation", () => {
  const sm = story([`${A} ${B}`, `${C} ${D}`]);
  const rows = [scene("어릴 때 우리 집은, 바닷가에  있었어요"), scene(`${C} ${D}`)];
  assert.deepEqual(missing(sm, rows), [B]);
  const c = check(rows, sm, "빠진 문장");
  assert.equal(c?.ok, false);
  assert.ok(c?.detail.includes(B));
  // a sentence cut over two scenes is heard
  assert.deepEqual(missing(sm, [scene(`${A} 아버지는 새벽마다`), scene(`배를 타고 나가셨어요. ${C} ${D}`)]), []);
});

test("a short sentence is not taken for heard inside another one", () => {
  const sm = story(["그래요. 저는 그래요 하고 대답했어요. 네."]);
  assert.deepEqual(missing(sm, [scene("저는 그래요 하고 대답했어요.")]), ["그래요.", "네."]);
  assert.deepEqual(missing(sm, [scene("그래요. 저는 그래요 하고 대답했어요. 네.")]), []);
});

for (const [where, rows] of [
  ["start", [card("제목"), scene(B), scene(`${C} ${D}`), scene(E)]],
  ["middle", [card("제목"), scene(`${A} ${B}`), scene(D), scene(E)]],
  ["middle of a scene", [card("제목"), scene(`${A} ${C}`), scene(`${D} ${E}`)]],
  ["end", [card("제목"), scene(`${A} ${B}`), scene(`${C} ${D}`)]],
] as const) {
  test(`putBackMissing restores order and text: missing at the ${where}`, () => {
    const sm = story([`${A} ${B} ${C}`, `${D} ${E}`]);
    const out = putBackMissing([...rows], sm);
    assert.equal(heard(out), [A, B, C, D, E].join(" "));
    assert.deepEqual(missing(sm, out), []);
    assert.deepEqual(runScenarioChecks(out, sm, 180).filter((c) => !c.ok), []);
    for (const r of out.filter((x) => x.narration)) assert.equal(r.durationSec, estimateSec(r.narration));
    assert.deepEqual(out[0], rows[0]); // the title card stays as it was
  });
}

test("the paragraph of a sentence put back is in the scene's sources", () => {
  const sm = story([A, B]);
  assert.deepEqual(putBackMissing([scene(A)], sm)[0].paragraphIds, ["p1", "p2"]);
});

test("a scene that would get longer than the rules is split, with its picture plan", () => {
  const sm = story([`${A} ${B} ${C} ${D}`]);
  const out = putBackMissing([scene(`${A} ${B} ${D}`, { method: "ai_video", visual: "바닷가 집" })], sm);
  assert.equal(heard(out), [A, B, C, D].join(" "));
  assert.deepEqual(out.map((r) => r.method), ["ai_video", "ai_image"]);
  assert.ok(out.every((r) => r.visual === "바닷가 집" && r.paragraphIds.length === 1 && r.narration.split(". ").length <= 3));
});

test("no picture left: the scene gets longer instead of a scene without a picture", () => {
  const sm = story([`${A} ${B} ${C} ${D}`, E], { max: 2 });
  const out = putBackMissing([scene(`${A} ${B} ${D}`), scene(E)], sm);
  assert.equal(out.length, 2);
  assert.equal(heard(out), [A, B, C, D, E].join(" "));
});

test("half of a long story missing: all of it comes back within the picture count", () => {
  const sm = story(LONG_PARAS);
  const out = putBackMissing(Array.from({ length: 20 }, (_, i) => scene(LONG.slice(i * 3, i * 3 + 3).join(" "))), sm);
  assert.equal(heard(out), LONG.join(" "));
  assert.ok(out.length <= 36, `${out.length} scenes`);
  assert.deepEqual(runScenarioChecks(out, sm, 600).filter((c) => !c.ok), []);
});

test("a leave_out sentence is not missed and not put back", () => {
  const sm = story([`${A} ${B} ${C}`], { leaveOut: ["그물"] });
  const rows = [scene(A)];
  assert.deepEqual(missing(sm, rows), [B]);
  assert.equal(heard(putBackMissing(rows, sm)), `${A} ${B}`);
});

test("a sentence that occurs twice must be heard twice, each in its place", () => {
  const sm = story([`${A} ${B} ${A} ${C}`]);
  for (const rows of [[scene(`${A} ${B}`), scene(C)], [scene(`${B} ${A}`), scene(C)]]) {
    assert.deepEqual(missing(sm, rows), [A]);
    assert.equal(heard(putBackMissing(rows, sm)), [A, B, A, C].join(" "));
  }
  assert.deepEqual(missing(sm, [scene([A, B, A, C].join(" "))]), []);
});

test("a reworded sentence gives way to the approved one (not heard twice)", () => {
  const sm = story([`${A} ${B} ${C}`]);
  const out = putBackMissing([scene(A), scene("아버지는 새벽에 바다로 나가셨어요.", { visual: "배" }), scene(C)], sm);
  assert.deepEqual(out.map((r) => r.narration), [A, B, C]);
  assert.equal(out[1].visual, "배"); // in the scene made for it
});

test("a title card with the title as narration stays a card when a sentence is put back", () => {
  const sm = story([`${A} ${B}`]);
  const out = putBackMissing([card("제목"), { ...card("바다 이야기"), sound: "narration", narration: "바다 이야기" }, scene(B)], sm);
  assert.deepEqual(out.map((r) => [r.method, r.narration]), [["title_card", ""], ["title_card", ""], ["ai_image", `${A} ${B}`]]);
});

test("any scenes the AI may give: the whole text is heard once, in order, within the picture count", () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const names = [A, B, C, D, E, "네.", "그랬어요.", '"얘야, 밥 먹자!" 하고 부르셨지요.', "그 길에는요."];
  for (let t = 0; t < 400; t++) {
    const paras = Array.from({ length: 1 + rnd(4) }, () => Array.from({ length: 1 + rnd(6) }, () => names[rnd(names.length)]).join(" "));
    const max = 2 + rnd(8);
    const sm = story(paras, { max, kind: rnd(2) ? "talking" : "pictures", reader: ["typecast", "self_read"][rnd(2)] });
    const all = paras.flatMap((p) => p.split(/(?<=\.)\s/));
    const said = all.filter(() => rnd(3) > 0);
    const rows: SceneRow[] = [card("제목")];
    while (said.length && rows.length <= max) rows.push(scene(rnd(6) ? said.splice(0, 1 + rnd(3)).join(" ") : "글에 없는 새로운 말이에요."));
    const out = putBackMissing(rows, sm);
    if (!missing(sm, rows).length) {
      assert.deepEqual(out, rows); // nothing missing: not touched
      continue;
    }
    assert.equal(norm(heard(out)), norm(all.join("")), JSON.stringify({ paras, rows: rows.map((r) => r.narration) }));
    assert.ok(out.filter((r) => r.method !== "title_card").length <= max);
    assert.ok(out.every((r) => r.method === "title_card" || (r.narration && r.visual && r.paragraphIds.length)));
  }
});

test("the quote of a real-voice scene counts; its unheard narration does not", () => {
  const voices = [`음 ${A} ${B}`];
  const real = (o: Partial<SceneRow> = {}) => scene("", { sound: "original", originalTellingId: "v1", originalQuote: A, ...o });
  const sm = story([`${A} ${B} ${C}`], { voices });
  assert.deepEqual(missing(sm, [real(), scene(`${B} ${C}`)]), []);
  // the sentence after the quote goes to the next scene: the real voice stays
  const out = putBackMissing([real(), scene(C)], sm);
  assert.equal(out[0].sound, "original");
  assert.equal(heard(out), [A, B, C].join(" "));
  // words written next to a quote are not heard with the narrator
  assert.deepEqual(missing(sm, [real({ narration: B }), scene(C)]), [A, B]);
  assert.equal(heard(putBackMissing([real({ narration: B }), scene(C)], sm)), [A, B, C].join(" "));
  // words under a "music" scene are not heard with the narrator either
  assert.equal(heard(putBackMissing([scene(A, { sound: "music" }), scene(C)], sm)), [A, B, C].join(" "));
  // real voices only: the last one becomes narration so that it can hold the sentence
  const end = putBackMissing([real()], story([`${A} ${B}`], { voices }));
  assert.equal(end[0].sound, "narration");
  assert.equal(end[0].originalQuote, null);
  assert.equal(heard(end), `${A} ${B}`);
});

test("talk: a sentence put back is narration of a spoken scene", () => {
  const sm = story([`${A} ${B} ${C}`], { kind: "talking", reader: "self_original" });
  const out = putBackMissing([card("제목"), scene(`${A} ${C}`)], sm);
  assert.deepEqual(out.map((r) => [r.sound, r.narration]), [["music", ""], ["narration", [A, B, C].join(" ")]]);
});

test("the customer's own voice: a sentence put back is kept in a scene of its own paragraph (read and recorded by paragraph)", () => {
  const sm = story([`${A} ${B}`, `${C} ${D}`], { reader: "self_read" });
  assert.deepEqual(putBackMissing([scene(`${A} ${B}`), scene(D)], sm).map((r) => r.narration), [`${A} ${B}`, `${C} ${D}`]);
  assert.deepEqual(putBackMissing([scene(`${A} ${B}`)], sm).map((r) => r.narration), [`${A} ${B}`, `${C} ${D}`]);
});

test("a story that is not steps7: prompts, request and checks unchanged", () => {
  const old = { steps7: false, videoKind: "pictures", making: "v4", narrationVoice: "typecast", targetSec: 180 };
  const sha = (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 16);
  // from the prompts at 02258c9
  assert.equal(sha(systemFor({ ...old, making: "v9" })), "f0f0596d34d5e6e0");
  assert.equal(sha(systemFor(old)), "37f17747855ead79");
  assert.equal(sha(systemFor({ ...old, narrationVoice: "self_read" })), "f9f1c214567b5918");
  assert.equal(sha(systemFor({ ...old, videoKind: "talking" })), "c9d6340175f4368e");
  const sm = story([`${A} ${B}`], { steps7: false });
  const rows = [scene(A, { durationSec: 180 })];
  const checks = runScenarioChecks(rows, sm, 180);
  assert.deepEqual(checks.map((c) => c.name), ["이야기 글에서만", "실제 목소리", "사진 사용 범위", "뺀 이야기", "근거 문단", "길이"]);
  assert.deepEqual(checks[5], { name: "길이", ok: true, detail: "180초 (기준 180초)" });
  assert.equal(runScenarioChecks([scene(A, { durationSec: 201 })], sm, 180)[5].ok, false);
  const text = writerContent(sm, "제목", []);
  assert.ok(text.includes("<target_seconds>180</target_seconds>"));
  assert.ok(!text.includes("max_pictures"));
});

test("steps7 prompts: every sentence, the length follows the text", () => {
  const base = { steps7: true, videoKind: "pictures", making: "v4", narrationVoice: "typecast", targetSec: 600 };
  for (const p of [base, { ...base, narrationVoice: "self_original" }, { ...base, videoKind: "talking" }]) {
    const s = systemFor(p);
    assert.ok(s.includes("모든 문장을") && s.includes("빠짐없이"));
    assert.ok(s.includes("전체 길이는 이야기 글을 따라갑니다"));
    assert.ok(s.includes("max_pictures"));
    assert.ok(!s.includes("문장을 고르거나 빼는 것은 되지만"));
    assert.ok(!s.includes("target_seconds를 넘지 않게"));
    assert.ok(!s.includes("narration은 비워도 됩니다"));
  }
  const sm = story(LONG_PARAS);
  // at estimateSec's speed, which counts the end marks too: (3,500 + 140) / 4 + 2, not targetSec 600
  assert.equal(fullTextSec(sm.p), 912);
  const text = writerContent(sm, "제목", []);
  assert.ok(text.includes("<target_seconds>912</target_seconds>"));
  assert.ok(text.includes("<max_pictures>36</max_pictures>"));
  assert.equal(norm("가 나."), "가나");
});

// --- fix round 1: the reviewer's cases ------------------------------------------

/** Spoken text without full stops: `n` words of 5 letters, all different. */
const spokenWords = (n: number, seed = 0) => Array.from({ length: n }, (_, i) => [3, 5, 7, 11, 13].map((k, j) => String.fromCharCode(0xac00 + ((i + seed + 1) * k * 97 + j * 613) % 11000)).join(""));
const failing = (rows: SceneRow[], sm: ReturnType<typeof story>) => runScenarioChecks(rows, sm, 600).filter((c) => !c.ok).map((c) => c.name);
const letters = (t: string) => norm(t).length;

test("4,690 letters without full stops, one word changed: only its stretch is replaced", () => {
  const words = spokenWords(938);
  const sm = story([words.join(" ")]);
  const said = [...words];
  said[400] = "다르게말함";
  const rows = Array.from({ length: 36 }, (_, i) => scene(said.slice(Math.floor((i * 938) / 36), Math.floor(((i + 1) * 938) / 36)).join(" "), { visual: `그림 ${i}` }));
  assert.ok(heardReport(sm.p, rows, []).share > 0.98);
  const out = putBackMissing(rows, sm);
  assert.equal(heard(out), words.join(" "));
  assert.equal(out.length, 36);
  assert.deepEqual(out.map((r) => r.visual), rows.map((r) => r.visual));
  assert.ok(out.filter((r, i) => r.narration !== rows[i].narration).length <= 2);
  assert.deepEqual(failing(out, sm), []);
});

test("talk: 900 letters without full stops never become one scene past 50 seconds", () => {
  const text = spokenWords(180).join(" ");
  const sm = story([text], { kind: "talking", reader: "self_original", max: 12 });
  const whole = [scene(text)];
  assert.deepEqual(failing(whole, sm), ["장면 길이"]);
  for (const rows of [whole, [scene("글에 없는 말이에요.")]]) {
    const out = putBackMissing(rows, sm);
    assert.equal(heard(out), text);
    assert.ok(out.length > 1 && out.every((r) => letters(r.narration) / 4 <= 50));
    assert.deepEqual(failing(out, sm), []);
  }
});

test("no picture left for a scene that must be split: two short neighbours share one", () => {
  const text = spokenWords(90).join(" ");
  const sm = story([`${A} ${B} ${C}`, text], { kind: "talking", reader: "self_original", max: 4 });
  const out = putBackMissing([scene(A), scene(B), scene(C), scene(text, { paragraphIds: ["p2"] })], sm);
  assert.equal(heard(out), `${A} ${B} ${C} ${text}`);
  assert.equal(out.length, 4);
  assert.ok(out.every((r) => letters(r.narration) / 4 <= 50));
});

const SICK = "아버지는 큰 병원에 오래 계셨고 저는 혼자서 버스를 타고 학교에 다녔어요.";

test("the approved words beside a leave_out stay, and the check says what was left out", () => {
  const sm = story([`${A} ${SICK} ${B} ${C}`], { leaveOut: ["병원"] });
  const clause = "저는 혼자서 버스를 타고 학교에 다녔어요.";
  for (const rows of [[scene(A), scene(clause), scene(C)], [scene(`${A} ${clause} ${C}`)]]) {
    assert.deepEqual(missing(sm, rows), [B]);
    const out = putBackMissing(rows, sm);
    assert.equal(heard(out), [A, clause, B, C].join(" "));
    const c = check(out, sm, "빠진 문장");
    assert.equal(c?.ok, true);
    assert.ok(c?.detail.includes(SICK));
  }
});

test("a leave_out word in a text without full stops exempts only its own stretch", () => {
  const words = spokenWords(200);
  words[100] = "병원에";
  const sm = story([words.join(" ")], { leaveOut: ["병원"] });
  const rows = [scene(words.slice(0, 20).join(" "))];
  const lost = missing(sm, rows);
  assert.ok(letters(lost.join("")) > 800, `${letters(lost.join(""))}`);
  const out = putBackMissing(rows, sm);
  assert.ok(!heard(out).includes("병원"));
  assert.ok(letters(heard(out)) > 900);
  assert.deepEqual(failing(out, sm), []);
});

test("a quote in slightly other words gives way to the approved sentence (not heard twice)", () => {
  const sm = story([`${A} ${B} ${C}`], { voices: ["음 아버지는 새벽마다 배 타고 나가셨어 그랬지"] });
  const rows = [scene(A), scene("", { sound: "original", originalTellingId: "v1", originalQuote: "아버지는 새벽마다 배 타고 나가셨어", visual: "새벽 배" }), scene(C)];
  const out = putBackMissing(rows, sm);
  assert.deepEqual(out.map((r) => [r.sound, r.narration]), [["narration", A], ["narration", B], ["narration", C]]);
  assert.equal(out[1].visual, "새벽 배");
  assert.equal(out[1].originalQuote, null);
  assert.deepEqual(failing(out, sm), []);
  // the quote as well as the sentence itself: told to the AI
  assert.deepEqual(failing([scene(`${A} ${B}`), rows[1], scene(C)], sm), ["문장 차례"]);
});

test("sentences out of order or said twice are a reason for another try", () => {
  const sm = story([`${A} ${B} ${C}`]);
  const why = (rows: SceneRow[]) => check(rows, sm, "문장 차례");
  assert.equal(why([scene(A), scene(B), scene(C)])?.ok, true);
  const swapped = why([scene(B), scene(A), scene(C)]);
  assert.ok(swapped && !swapped.ok && swapped.detail.includes("차례"));
  const twice = why([scene(A), scene(`${B} ${A}`), scene(C)]);
  assert.ok(twice && !twice.ok && twice.detail.includes(A));
});

// --- generateScenario with a given writer and clock (local DB, no AI, nothing after the scenes) ---

// not left in "scenario_generating": a development worker would start them again with the real AI
const made: string[] = [];
test.after(() => db.project.updateMany({ where: { id: { in: made } }, data: { status: "canceled", canceledAt: new Date() } }));
async function paidStory(text: string, steps7 = true) {
  const p = await db.project.create({
    data: {
      code: `SC${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, flow: "v9", service: "story", videoKind: "pictures", steps7, making: "v4", status: "scenario_generating", narrationVoice: "typecast",
      drafts: { create: { version: 1, status: "approved", kind: "own", title: "바다", createdBy: "ai", checks: [], paragraphs: { create: [{ order: 0, text, sources: [], showingIds: [] }] } } },
    },
  });
  made.push(p.id);
  return p;
}
type Write = NonNullable<NonNullable<Parameters<typeof generateScenario>[1]>["write"]>;
const said = (...texts: string[]): Awaited<ReturnType<Write>> => ({
  scenes: texts.map((narration) => ({ paragraphRefs: ["P1"], narration, sound: "narration", originalRef: null, originalQuote: null, visual: "바닷가", method: "ai_image", showingRefs: [], durationSec: 3, face: "none" })),
});
/** Run with these answers, each taking `sec` seconds; what was asked, saved and passed on. */
async function runWith(p: { id: string }, answers: Awaited<ReturnType<Write>>[], sec = 1, during?: () => Promise<unknown>) {
  let clock = 1_000_000;
  const asked: string[][] = [];
  const routed: boolean[] = [];
  await generateScenario(p.id, {
    now: () => clock,
    write: async (_sm, _key, reasons) => {
      asked.push(reasons);
      clock += sec * 1000;
      await during?.();
      return answers[asked.length - 1] ?? null;
    },
    route: async (_p, _s, ok) => void routed.push(ok),
  });
  const sc = await db.scenario.findFirst({ where: { projectId: p.id }, orderBy: { version: "desc" }, include: { scenes: { orderBy: { order: "asc" } } } });
  return { asked, routed, sc, text: sc?.scenes.map((s) => s.narration).join(" ") };
}
const TEN = LONG.slice(0, 12);

test("generateScenario: only missing sentences and 90% heard → put back at once, one AI call", async () => {
  const r = await runWith(await paidStory(TEN.join(" ")), [said(...TEN.filter((_, i) => i !== 5))]);
  assert.equal(r.asked.length, 1);
  assert.equal(r.text, TEN.join(" "));
  assert.deepEqual(r.routed, [true]);
});

test("generateScenario: less than 90% heard → asked again with the missing sentences", async () => {
  const r = await runWith(await paidStory(TEN.join(" ")), [said(...TEN.slice(0, 9)), said(...TEN)]);
  assert.equal(r.asked.length, 2);
  assert.ok(r.asked[1].some((x) => x.startsWith("빠진 문장") && x.includes(TEN[11])));
  assert.equal(r.text, TEN.join(" "));
});

test("generateScenario: no new try after 150 s, and the best scenes so far are used", async () => {
  const p = await paidStory(TEN.join(" "));
  const r = await runWith(p, [said(...TEN.slice(0, 9)), said(TEN[0]), said(...TEN)], 80);
  assert.equal(r.asked.length, 2); // the third would start at 160 s
  assert.equal(r.text, TEN.join(" "));
  assert.ok(r.sc!.scenes.length >= 9); // from the first answer (9 scenes), not the second (1)
  assert.deepEqual(r.routed, [true]);
  // within the time: up to three tries as before
  assert.equal((await runWith(await paidStory(TEN.join(" ")), [said(TEN[0]), said(TEN[0]), said(TEN[0]), said(...TEN)], 70)).asked.length, 3);
});

test("generateScenario: an older story keeps its three tries and its last scenes", async () => {
  const bad = (n: number) => said(...TEN.slice(0, n), "글에 없는 말이에요.");
  const r = await runWith(await paidStory(TEN.join(" "), false), [bad(9), bad(2), bad(1)], 200);
  assert.equal(r.asked.length, 3);
  assert.equal(r.text, [TEN[0], "글에 없는 말이에요."].join(" "));
  assert.deepEqual(r.routed, [false]);
});

/** As if nothing had moved for `ms` (updatedAt is written by Prisma, so by SQL here). */
const age = (id: string, ms: number) => db.$executeRaw`UPDATE "Project" SET "updatedAt" = ${new Date(Date.now() - ms)} WHERE id = ${id}`;

test("claimScenario: after 20 minutes, one claim only, twice at most, then Tim", async () => {
  const p = await paidStory(A);
  await age(p.id, SCENARIO_STALE_MS - 60_000);
  assert.equal(await claimScenario(p.id), null);
  for (const no of [1, 2]) {
    await age(p.id, SCENARIO_STALE_MS + 60_000);
    assert.ok((await staleScenarios()).some((x) => x.id === p.id));
    const got = await Promise.all([claimScenario(p.id), claimScenario(p.id), claimScenario(p.id)]);
    assert.deepEqual(got.filter(Boolean), ["start"], `restart ${no}`);
  }
  await age(p.id, SCENARIO_STALE_MS + 60_000);
  assert.equal(await claimScenario(p.id), "stopped");
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: p.id } })).status, "scenario_failed");
  assert.equal(await db.event.count({ where: { projectId: p.id, type: "scenario_failed" } }), 1);
  assert.equal(await claimScenario(p.id), null);
  // an older flow is left alone
  const old = await paidStory(A, false);
  await age(old.id, SCENARIO_STALE_MS * 2);
  assert.equal(await claimScenario(old.id), null);
});

test("a late first run writes nothing once the story was started again", async () => {
  for (const answer of [said(A), null]) {
    const p = await paidStory(A);
    const late = await runWith(p, [answer], 1, async () => {
      await age(p.id, SCENARIO_STALE_MS + 60_000);
      if ((await claimScenario(p.id)) !== "start") return;
      const second = await runWith(p, [said(A)]);
      assert.deepEqual(second.routed, [true]);
      await db.project.update({ where: { id: p.id }, data: { status: "scene_preparing" } });
    });
    assert.deepEqual(late.routed, []);
    const all = await db.scenario.findMany({ where: { projectId: p.id }, orderBy: { version: "asc" }, include: { scenes: true } });
    assert.deepEqual(all.map((s) => [s.status, s.scenes.length]), [["superseded", 0], ["generating", 1]]);
    assert.equal((await db.project.findUniqueOrThrow({ where: { id: p.id } })).status, "scene_preparing");
    assert.equal(await db.event.count({ where: { projectId: p.id, type: "scenario_failed" } }), 0);
  }
});
