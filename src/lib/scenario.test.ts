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
import { approveAuto, claimScenario, estimateSec, fullTextSec, generateScenario, heardReport, putBackMissing, runScenarioChecks, SCENARIO_STALE_MS, staleScenarios, systemFor, writerContent, type SceneRow } from "./scenario";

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
const missing = (sm: ReturnType<typeof story>, rows: SceneRow[]) => heardReport(sm.p, rows, sm.m.leaveOut.flatMap((x) => x.words)).missing;

/** The one check of what is heard (7-step stories). */
const WHOLE = "글 그대로 한 번씩";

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
  assert.ok(checks.some((c) => c.name === WHOLE));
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
  const c = check(rows, sm, WHOLE);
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
    if (check(rows, sm, WHOLE)?.ok) {
      assert.deepEqual(out, rows); // the whole text once, in order: not touched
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

test("the approved words beside a leave_out stay, and the check stops the story and says what was left out", () => {
  const sm = story([`${A} ${SICK} ${B} ${C}`], { leaveOut: ["병원"] });
  const clause = "저는 혼자서 버스를 타고 학교에 다녔어요.";
  for (const rows of [[scene(A), scene(clause), scene(C)], [scene(`${A} ${clause} ${C}`)]]) {
    assert.deepEqual(missing(sm, rows), [B]);
    const out = putBackMissing(rows, sm);
    assert.equal(heard(out), [A, clause, B, C].join(" "));
    const c = check(out, sm, WHOLE);
    assert.equal(c?.ok, false); // approved text that is not heard: never silently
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
  assert.deepEqual(failing(out, sm), [WHOLE]);
});

// --- fix round 2: a real voice plays only when its words are in the approved text ---

const real = (quote: string, o: Partial<SceneRow> = {}) => scene("", { sound: "original", originalTellingId: "v1", originalQuote: quote, visual: "목소리 그림", ...o });

for (const [text, quote] of [
  ["어머니가 많이 우셨어요.", "어머니가 많이 울었어"],
  ["저는 스무 살에 서울로 갔어요.", "내가 스무 살에 서울 갔어"],
  ["저는 1975년에 미국에 왔어요.", "저는 천구백칠십오년에 미국에 왔어요"],
  ["우리는 작은 가게를 열었습니다.", "우리가 작은 가게를 했어요"],
  [B, "아버지는 새벽마다 배 타고 나가셨어"],
  [B, `음 ${B}`],
]) {
  test(`a quote that is not in the text gives way to the approved sentence: ${quote}`, () => {
    const sm = story([`${A} ${text} ${C}`], { voices: [`음 ${quote} 그랬지`] });
    const rows = [scene(A), real(quote), scene(C)];
    const out = putBackMissing(rows, sm);
    assert.deepEqual(out.map((r) => [r.sound, r.narration]), [["narration", A], ["narration", text], ["narration", C]]);
    assert.equal(out[1].visual, "목소리 그림"); // in its place, with its picture
    assert.equal(out[1].originalQuote, null);
    assert.deepEqual(failing(out, sm), []);
    assert.equal(check(rows, sm, WHOLE)?.ok, false);
    // the approved sentence is narrated too, nothing is missing: the quote goes away all the same
    for (const both of [[scene(`${A} ${text}`), real(quote), scene(C)], [scene(A), real(quote), scene(`${text} ${C}`)]]) {
      assert.deepEqual(missing(sm, both), []);
      assert.equal(check(both, sm, WHOLE)?.ok, false);
      const left = putBackMissing(both, sm);
      assert.equal(heard(left), [A, text, C].join(" "));
      assert.ok(left.every((r) => r.sound === "narration"));
      assert.deepEqual(failing(left, sm), []);
    }
  });
}

test("a quote that is in the approved text plays, whatever its spacing and punctuation", () => {
  const sm = story([`${A} ${B} ${C} ${D}`], { voices: ["음 아버지는 새벽 마다, 배를 타고 나가셨어요 어머니는 마당에서 그물을 고치셨지요"] });
  for (const rows of [
    [scene(A), real("아버지는 새벽 마다, 배를 타고 나가셨어요"), scene(`${C} ${D}`)],
    [scene(A), real("아버지는 새벽 마다, 배를 타고 나가셨어요 어머니는 마당에서 그물을 고치셨지요"), scene(D)], // two sentences
  ]) {
    assert.deepEqual(failing(rows, sm), []);
    assert.deepEqual(putBackMissing(rows, sm), rows);
  }
  // another sentence missing: put back, and the voice still plays
  const out = putBackMissing([scene(A), real("아버지는 새벽 마다, 배를 타고 나가셨어요"), scene(D)], sm);
  assert.deepEqual(out.map((r) => r.sound), ["narration", "original", "narration"]);
  assert.equal(out[2].narration, `${C} ${D}`);
});

test("part of a sentence as a quote: never that part and the whole sentence without a word", () => {
  const sm = story([`${A} ${B} ${C}`], { voices: [B] });
  // the rest of it is narrated next: one sentence over two scenes
  const halves = [scene(A), real("아버지는 새벽마다"), scene("배를 타고 나가셨어요."), scene(C)];
  assert.deepEqual(putBackMissing(halves, sm), halves);
  assert.deepEqual(failing(halves, sm), []);
  // the rest is narrated nowhere: the whole sentence instead
  const out = putBackMissing([scene(A), real("아버지는 새벽마다"), scene(C)], sm);
  assert.deepEqual(out.map((r) => [r.sound, r.narration]), [["narration", A], ["narration", B], ["narration", C]]);
});

// --- fix round 3: one rule — what is heard is the approved text, once and in order ---

test("a quote that is not in the recording, or a quote in a talk story, is not narrated next to the approved sentence", () => {
  for (const [voices, kind] of [[["다른 이야기"], "pictures"], [["아버지가 배 타고 나갔어"], "talking"]] as const) {
    const sm = story([`${A} ${B} ${C}`], { voices: [...voices], kind });
    const rows = [scene(`${A} ${B}`), real("아버지가 배 타고 나갔어"), scene(C)];
    assert.equal(heard(putBackMissing(rows, sm)), [A, B, C].join(" "));
    assert.deepEqual(failing(putBackMissing(rows, sm), sm), []);
    // as toScenes leaves them: the quote's words are narration
    const said = [rows[0], scene("아버지가 배 타고 나갔어"), rows[2]];
    const c = check(said, sm, WHOLE);
    assert.ok(c && !c.ok && c.detail.includes("글에 없는 말") && c.detail.includes("아버지가 배 타고 나갔어"), c?.detail);
  }
});

test("a quote of words that are narrated as well is heard once", () => {
  const sm = story([`${A} ${B} ${C}`], { voices: [`${A} ${B} ${C}`] });
  const all = [A, B, C].join(" ");
  // over a sentence end, and part of a sentence: the narration stays
  for (const quote of ["배를 타고 나가셨어요 어머니는 마당에서", "아버지는 새벽마다", "아버지는 새벽마다 배를 타고 나가셨어요 어머니는 마당에서"]) {
    for (const rows of [[scene(`${A} ${B}`), real(quote), scene(C)], [scene(all), real(quote)], [real(quote), scene(all)]]) {
      const out = putBackMissing(rows, sm);
      assert.equal(heard(out), all);
      assert.ok(out.every((r) => r.sound === "narration"));
      const c = check(rows, sm, WHOLE);
      assert.ok(c && !c.ok && c.detail.includes("두 번 들림"), c?.detail);
    }
  }
  // a whole sentence: the real voice stays and the narration ends before it, or starts after it
  for (const rows of [[scene(`${A} ${B}`), real(B), scene(C)], [scene(A), real(B), scene(`${B} ${C}`)]]) {
    assert.equal(check(rows, sm, WHOLE)?.ok, false);
    const out = putBackMissing(rows, sm);
    assert.deepEqual(out.map((r) => [r.sound, r.originalQuote ?? r.narration]), [["narration", A], ["original", B], ["narration", C]]);
    assert.deepEqual(failing(out, sm), []);
  }
  // … but not when the scene would have to be cut in its middle
  assert.deepEqual(putBackMissing([scene(all), real(B)], sm).map((r) => [r.sound, r.narration]), [["narration", all]]);
});

test("text without full stops: a 24-letter quote that is narrated as well is found at every position", () => {
  const words = spokenWords(60);
  const sm = story([words.join(" ")], { voices: [words.join(" ")] });
  const rows = Array.from({ length: 6 }, (_, i) => scene(words.slice(i * 10, i * 10 + 10).join(" ")));
  for (let at = 0; at < 50; at++) {
    const quote = words.slice(at, at + 5).join(" ").slice(0, 28);
    const both = [...rows.slice(0, 3), real(quote), ...rows.slice(3)];
    assert.equal(norm(heard(putBackMissing(both, sm))), norm(words.join("")), `${at}`);
    assert.equal(check(both, sm, WHOLE)?.ok, false, `${at}`);
  }
});

test("a title card whose voice is silenced is 3 to 5 seconds again", () => {
  const sm = story([`${A} ${B}`], { voices: ["제가 살아온 바다 이야기를 이제부터 천천히 들려 드릴게요"] });
  const title = real("제가 살아온 바다 이야기를 이제부터 천천히 들려 드릴게요", { method: "title_card", durationSec: 9 });
  for (const t of [title, { ...title, sound: "narration", narration: title.originalQuote!, originalQuote: null, originalTellingId: null }]) {
    const out = putBackMissing([t, scene(`${A} ${B}`)], sm);
    assert.deepEqual([out[0].method, out[0].sound, out[0].narration, out[0].originalQuote], ["title_card", "music", "", null]);
    assert.ok(out[0].durationSec >= 3 && out[0].durationSec <= 5, `${out[0].durationSec}`);
  }
});

test("a sentence with a leave_out word that is heard all the same is silenced", () => {
  const sm = story([`${A} ${SICK} ${B}`], { leaveOut: ["병원"] });
  const rows = [scene(`${A} ${SICK}`), scene(B)];
  assert.equal(heard(putBackMissing(rows, sm)), `${A} ${B}`);
  const c = check(rows, sm, WHOLE);
  assert.ok(c && !c.ok && c.detail.includes("빼 달라고 한 말"), c?.detail);
});

test("the check names the first difference", () => {
  const sm = story([`${A} ${B} ${C}`]);
  for (const [texts, kind, what] of [
    [[A, C], "빠진 문장", B], [[A, B, "글에 없는 말이에요.", C], "글에 없는 말", "글에 없는 말이에요"],
    [[A, B, A, C], "두 번 들림", "어릴 때 우리 집은"], [[A, C, B], "차례가 다름", "어머니는 마당에서"],
  ] as const) {
    const first = check(texts.map((t) => scene(t)), sm, WHOLE)!.detail.split(" / ")[0];
    assert.ok(first.includes(kind) && first.includes(what), first);
  }
});

test("2,500 random stories and scenes: after the put-back the approved text is heard exactly once, in order", () => {
  let seed = 20261215;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const pick = <T,>(xs: readonly T[]) => xs[rnd(xs.length)];
  const vocabulary = "저는 우리 어머니가 아버지는 1975년에 미국에 New York 에서 작은 가게를 3번 열고 네 그 길에 동생과 JFK 공항 100달러 새벽마다 학교에 갔어요 했지요 그래요 바다 병원에 큰 좋은 날 (웃음) 빵집, 2층 집에서 살았습니다".split(" ");
  const sentence = () => Array.from({ length: 1 + rnd(12) }, () => pick(vocabulary)).join(" ");
  let plays = 0, held = 0, stopped = 0;
  for (let t = 0; t < 2500; t++) {
    const pool = Array.from({ length: 1 + rnd(7) }, sentence);
    const stops = rnd(3) > 0;
    const paras = Array.from({ length: 1 + rnd(3) }, () => Array.from({ length: 1 + rnd(6) }, () => pick(pool) + (stops ? pick([".", ".", "?", "!", "…"]) : "")).join(" "));
    const leaveOut = rnd(4) === 0 ? [pick(["병원", "큰 병원", "미국", "바다"])] : undefined;
    const words = paras.join(" ").split(" ");
    // what the AI made of it: cut anywhere (also inside a word), dropped, changed, repeated, moved
    const told = words.flatMap((w) => (rnd(25) === 0 ? pick([[], [pick(vocabulary)], [w, w], [w, "새말"]]) : [w]));
    if (rnd(4) === 0) told.push(...told.splice(rnd(told.length), 1 + rnd(8)));
    const text = told.join(" ");
    const kind = rnd(4) ? "pictures" : "talking";
    const max = 2 + rnd(14);
    const sm = story(paras, { leaveOut, max, kind, voices: [words.join(" ") + " 음 그때 말이야"], reader: pick(["typecast", "self_read", "self_original"]) });
    const rows: SceneRow[] = rnd(2) ? [card("제목")] : [];
    const quote = () => {
      const a = rnd(words.length), w = words.slice(a, a + 1 + rnd(10));
      return pick([w.join(" "), w.join(" ").replace(/[.?!…,]/g, ""), pick(paras).split(/(?<=[.?!])\s/)[0], `음 ${w.join(" ")}`, w.join(" ").slice(1), "음 그때 말이야", "녹음에 없는 말"]);
    };
    for (let a = 0; a < text.length || !rows.length; ) {
      const b = a + 5 + rnd(60);
      const part = text.slice(a, rnd(8) ? b + Math.max(0, text.slice(b).search(/\s|$/)) : b);
      a += Math.max(1, part.length);
      const k = rnd(12);
      if (k === 0) rows.push(real(quote(), { method: pick(["ai_image", "title_card"]) }));
      if (k === 1) rows.push(real(part));
      else if (k === 2) rows.push(real(quote(), { narration: part }));
      else if (k === 3) rows.push(scene(part, { sound: "music" }));
      else rows.push(scene(part, { method: pick(["ai_image", "ai_image", "ai_video", "title_card"]) }));
    }
    const out = putBackMissing(rows, sm);
    const say = () => JSON.stringify({ paras, leaveOut, kind, rows: rows.map((r) => [r.sound, r.method, r.narration, r.originalQuote]), out: out.map((r) => [r.sound, r.narration, r.originalQuote]) });
    // judged here without the code's own rule when nothing is left out
    if (!leaveOut) assert.equal(norm(heard(out)), norm(paras.join("")), say());
    const ok = check(out, sm, WHOLE)?.ok;
    if (!leaveOut) assert.equal(ok, norm(paras.join("")).length > 0, say());
    // judged without the code's own rule: whatever the reason, approved text that is not heard stops the story
    for (const xs of [out, rows]) if (check(xs, sm, WHOLE)?.ok) assert.equal(norm(heard(xs)), norm(paras.join("")), say());
    if (leaveOut) {
      const word = norm(leaveOut[0]);
      if (!norm(paras.join("")).includes(word)) assert.equal(ok, true, say());
      if (paras.some((p) => norm(p).includes(word))) {
        assert.equal(ok, false, say());
        stopped++;
      }
      // every sentence without the word is there, in order; and the word itself went away each time
      const all = norm(heard(out)), ban = norm(leaveOut[0]);
      let from = 0, cut = 0;
      for (const x of paras.flatMap((p) => p.split(/(?<=[.?!])\s+/)).map(norm)) {
        const times = x.split(ban).length - 1;
        cut += times * ban.length;
        if (times || !x) continue;
        const at = all.indexOf(x, from);
        assert.ok(at >= 0, say());
        from = at + x.length;
      }
      assert.ok(all.length <= norm(paras.join("")).length - cut, say());
    }
    assert.ok(out.every((r) => r.sound !== "music" || !r.narration), say());
    // no picture more than the story has (or than the AI used already)
    const pictures = (xs: SceneRow[]) => {
      const videos = xs.filter((r) => r.method === "ai_video").length;
      return xs.filter((r) => r.method !== "title_card").length - videos + (kind === "talking" ? videos : Math.max(0, videos - 3));
    };
    assert.ok(pictures(out) <= Math.max(max, pictures(rows)), say());
    assert.ok(out.every((r) => r.sound !== "original" || (kind === "pictures" && norm(sm.v[0].text).includes(norm(r.originalQuote!)))), say());
    assert.deepEqual(putBackMissing(out, sm).map((r) => r.originalQuote ?? r.narration).join(" ").replace(/\s+/g, ""), out.map((r) => r.originalQuote ?? r.narration).join(" ").replace(/\s+/g, ""));
    if (out.some((r) => r.sound === "original")) plays++;
    if (check(rows, sm, WHOLE)?.ok) held++;
  }
  assert.ok(plays > 100 && held > 50 && stopped > 100, `${plays} with a real voice, ${held} untouched, ${stopped} stopped by a leave_out`);
});

test("any mix of exact and other quotes: the whole text is heard once, in order, and only exact quotes play", () => {
  let seed = 11;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const voices = [`${A} ${B} ${C} ${D} ${E} 아버지가 배 타고 나갔어. 우리가 학교에 갔지 뭐. 음 ${C}`];
  for (let t = 0; t < 400; t++) {
    const all = [A, B, C, D, E].filter(() => rnd(5) > 0);
    if (!all.length) continue;
    const sm = story(rnd(2) ? [all.join(" ")] : all, { voices, reader: ["typecast", "self_read", "self_original"][rnd(3)] });
    const rows: SceneRow[] = [card("제목")];
    for (const x of all) {
      const k = rnd(6);
      if (k === 0) rows.push(real(["아버지가 배 타고 나갔어", "우리가 학교에 갔지 뭐", `음 ${C}`][rnd(3)])); // instead of the sentence
      if (k === 1) rows.push(real("우리가 학교에 갔지 뭐"), scene(x)); // as well as the sentence
      if (k === 2) rows.push(real(x));
      if (k > 3) rows.push(scene(x));
    }
    const out = putBackMissing(rows, sm);
    assert.equal(norm(heard(out)), norm(all.join("")), JSON.stringify(rows.map((r) => r.originalQuote ?? r.narration)));
    assert.deepEqual(failing(out, sm), []);
  }
});

test("a quote that is not in the text takes its exact sentences along as narration", () => {
  const sm = story([`${A} ${B} ${C} ${D}`], { voices: [`${B} 어머니는 그물 고치셨지`] });
  const out = putBackMissing([scene(A), real(`${B} 어머니는 그물 고치셨지`), scene(D)], sm);
  assert.equal(heard(out), [A, B, C, D].join(" "));
  assert.deepEqual(failing(out, sm), []);
});

test("sentences out of order or said twice are a reason for another try", () => {
  const sm = story([`${A} ${B} ${C}`]);
  const why = (rows: SceneRow[]) => check(rows, sm, WHOLE);
  assert.equal(why([scene(A), scene(B), scene(C)])?.ok, true);
  const swapped = why([scene(B), scene(A), scene(C)]);
  assert.ok(swapped && !swapped.ok && swapped.detail.includes("차례"));
  const twice = why([scene(A), scene(`${B} ${A}`), scene(C)]);
  assert.ok(twice && !twice.ok && twice.detail.includes("어릴 때 우리 집은"));
});

// --- generateScenario with a given writer and clock (local DB, no AI, nothing after the scenes) ---

// not left in "scenario_generating": a development worker would start them again with the real AI
const made: string[] = [];
test.after(() => db.project.updateMany({ where: { id: { in: made } }, data: { status: "canceled", canceledAt: new Date(), erasedAt: null } }));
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
  assert.ok(r.asked[1].some((x) => x.startsWith(WHOLE) && x.includes("빠진 문장") && x.includes(TEN[11])));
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
    assert.equal(got.filter(Boolean).length, 1, `restart ${no}`);
    assert.ok(!got.includes("stopped"));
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
      if (!(await claimScenario(p.id))) return;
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

test("generateScenario: a quote that is not in the text is a reason for another try, and never saved", async () => {
  const p = await paidStory(`${A} 어머니가 많이 우셨어요. ${C}`);
  const teller = await db.participant.create({ data: { projectId: p.id, name: "고객", role: "subject" } });
  await db.telling.create({ data: { projectId: p.id, participantId: teller.id, kind: "voice", part: "story", text: "음 어머니가 많이 울었어" } });
  const answer = said(A, "어머니가 많이 우셨어요.", "", C)!; // nothing is missing
  Object.assign(answer.scenes[2], { sound: "original", originalRef: "V1", originalQuote: "어머니가 많이 울었어" });
  const r = await runWith(p, [answer, answer, answer]);
  assert.equal(r.asked.length, 3);
  assert.ok(r.asked[1].some((x) => x.startsWith(WHOLE) && x.includes("어머니가 많이 울었어")));
  assert.deepEqual(r.sc!.scenes.map((s) => [s.sound, s.narration]), [["narration", A], ["narration", "어머니가 많이 우셨어요."], ["narration", C]]);
  assert.deepEqual(r.routed, [true]);
});

const GONE = [["canceled", { canceledAt: new Date() }], ["erased", { erasedAt: new Date() }]] as const;
for (const [name, data] of GONE) {
  test(`a story ${name} before the run starts is left as it is`, async () => {
    const p = await paidStory(A);
    const before = await db.project.update({ where: { id: p.id }, data: { ...data, status: name } });
    const r = await runWith(p, [said(A)]);
    assert.equal(r.asked.length, 0);
    assert.equal(r.sc, null);
    assert.deepEqual(await db.project.findUniqueOrThrow({ where: { id: p.id } }), before);
  });

  test(`a story ${name} during the run is not written to`, async () => {
    for (const answer of [said(A), null]) {
      const p = await paidStory(A);
      const r = await runWith(p, [answer], 100, () => db.project.update({ where: { id: p.id }, data }));
      assert.deepEqual(r.routed, []);
      assert.equal(r.sc!.scenes.length, 0);
      assert.equal((await db.project.findUniqueOrThrow({ where: { id: p.id } })).status, "scenario_generating"); // as it was
      assert.equal(await db.event.count({ where: { projectId: p.id } }), 0);
    }
  });

  test(`a story ${name} while the pictures' content is checked is not approved`, async () => {
    const p = await paidStory(A);
    const r = await runWith(p, [said(A)]);
    await db.project.update({ where: { id: p.id }, data: { ...data, status: name } });
    assert.equal(await approveAuto(p.id, r.sc!.id, true), false);
    assert.equal((await db.project.findUniqueOrThrow({ where: { id: p.id } })).status, name);
    assert.equal((await db.scenario.findUniqueOrThrow({ where: { id: r.sc!.id } })).status, "generating");
  });
}

test("a run that was cut off hands Tim's note to the next one", async () => {
  const p = await paidStory(A);
  let note: unknown;
  await generateScenario(p.id, {
    timNote: "바다 장면을 먼저",
    write: async () => {
      await age(p.id, SCENARIO_STALE_MS + 60_000);
      note ??= ((await claimScenario(p.id)) as { timNote?: string }).timNote;
      return null;
    },
    route: async () => {},
  });
  assert.equal(note, "바다 장면을 먼저");
});

test("preparing the pictures fails after the automatic approval: the story stops where Tim is told", async () => {
  const run = async (p: { id: string }, status: string, more: () => Promise<unknown> = async () => {}) => {
    await generateScenario(p.id, {
      write: async () => said(A),
      route: async (id, scenarioId) => {
        await db.scenario.update({ where: { id: scenarioId }, data: { status: "approved" } });
        await db.project.update({ where: { id }, data: { stage: 7, status } });
        await more();
        throw new Error("prepareV4 stopped");
      },
    });
    const after = await db.project.findUniqueOrThrow({ where: { id: p.id } });
    return [after.status, await db.event.count({ where: { projectId: p.id, type: "scenario_failed" } })]; // what timAlert 6b looks for
  };
  assert.deepEqual(await run(await paidStory(A), "scene_preparing"), ["scenario_failed", 1]);
  assert.deepEqual(await run(await paidStory(A), "collecting_assets"), ["scenario_failed", 1]); // the picture jobs could not be queued
  for (const [, data] of GONE) {
    const p = await paidStory(A);
    assert.deepEqual(await run(p, "scene_preparing", () => db.project.update({ where: { id: p.id }, data })), ["scene_preparing", 0]);
  }
});

test("generateScenario: approved text with a leave_out word, or with no words, stops before any AI call and Tim is told", async () => {
  const leave = await paidStory(`${A} ${SICK} ${B}`);
  await db.followUp.create({ data: { projectId: leave.id, tellingId: "t1", round: 1, key: "sensitive:t1", source: "ai", choices: [], showingIds: [], kind: "sensitive", text: "병원 이야기", status: "answered", answer: "빼 주세요" } });
  await db.event.create({ data: { projectId: leave.id, type: "sensitive_flag", detail: { tellingId: "t1", note: "병원 이야기", words: ["병원"] } } });
  for (const p of [leave, await paidStory("… ?!")]) {
    const r = await runWith(p, [said(A, B), said(A, B), said(A, B)]);
    assert.deepEqual([r.asked.length, r.routed], [0, []]);
    assert.equal((await db.project.findUniqueOrThrow({ where: { id: p.id } })).status, "scenario_failed");
    assert.equal(await db.event.count({ where: { projectId: p.id, type: "scenario_failed" } }), 1); // what timAlert 6b looks for
  }
  assert.equal(check([card("제목")], story(["…"]), WHOLE)?.ok, false); // the check itself, too
});

test("generateScenario: a quote that is not in the recording does not reach the scenes", async () => {
  const answer = () => {
    const a = said(`${A} ${B}`, "", C)!;
    Object.assign(a.scenes[1], { sound: "original", originalRef: "V1", originalQuote: "아버지가 배 타고 나갔어" });
    return a;
  };
  const p = await paidStory([A, B, C].join(" "));
  const teller = await db.participant.create({ data: { projectId: p.id, name: "고객", role: "subject" } });
  await db.telling.create({ data: { projectId: p.id, participantId: teller.id, kind: "voice", part: "story", text: B } });
  const r = await runWith(p, [answer(), answer(), answer()]);
  assert.equal(r.text, [A, B, C].join(" "));
  assert.deepEqual(r.routed, [true]);
});

test("generateScenario: if the put-back ever leaves something else than the text, the story stops where Tim is told", async () => {
  for (const broken of [(rows: SceneRow[]) => rows, () => []]) {
    const p = await paidStory([A, B, C].join(" "));
    const routed: boolean[] = [];
    await generateScenario(p.id, { write: async () => said(A, C), putBack: broken, route: async (_p, _s, ok) => void routed.push(ok) });
    assert.deepEqual(routed, []);
    assert.equal((await db.project.findUniqueOrThrow({ where: { id: p.id } })).status, "scenario_failed");
    assert.equal(await db.event.count({ where: { projectId: p.id, type: "scenario_failed" } }), 1); // what timAlert 6b looks for
  }
});
