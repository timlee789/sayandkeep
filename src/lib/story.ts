import { cache } from "react";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { createStory, openStoryPayment } from "./customer";
import { KEEP_TEXT_MAX_SEC } from "./keep/rules";
import { MAX_SCRIPT_SEC, MAX_SEC, MIN_SCRIPT_SEC, aiLimits, lengthFor } from "./price";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { logEvent } from "./flow";
import { transcribeTelling, type Unsure } from "./transcribe";
import { oneStep } from "./oneStep";
import { generateScenario } from "./scenario"; // DEC-013 4절 2 (hidden from the customer)
export const UNCLEAR_MAX = 8; // DEC-014 3절 2
const fixModel = () => process.env.FIX_MODEL || "claude-sonnet-5-5"; // DEC-012 5절 2: a faster model, to be measured

// --- small helpers -----------------------------------------------------------

export type Sentence = { s: string; y?: 1 }; // y: changed in the last round (shown yellow)

/** Split Korean text into sentences (keeps the end marks). */
export function splitSentences(text: string): string[] {
  return (text.match(/[^.!?。…]+(?:[.!?。…]+["”’)]*|$)/g) ?? [])
    .map((x) => x.trim())
    .filter(Boolean);
}

/** About how long the text takes to read aloud (Korean narration ≈ 5 syllables a second). */
export function readSeconds(text: string) {
  const chars = text.replace(/\s/g, "").length;
  return Math.round(chars / 5);
}
export const showMinutes = (sec: number) => {
  if (sec < 60) return `${sec}초`;
  const r = Math.round(sec / 10) * 10; // to 10 seconds (3:55 → 4분, not 3분 60초)
  return `${Math.floor(r / 60)}분${r % 60 ? ` ${r % 60}초` : ""}`;
};

const bigrams = (x: string) => {
  const t = x.replace(/[\s.,!?…·'"“”‘’~\-]/g, "");
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
};
/** How much of a sentence is made of the source's own pieces (0..1). */
export function coverage(sentence: string, source: string) {
  const a = bigrams(sentence);
  if (!a.size) return 1;
  const b = bigrams(source);
  let hit = 0;
  a.forEach((g) => b.has(g) && hit++);
  return hit / a.size;
}
/** Numbers in `after` that the customer never said (names are checked by the model's instruction). */
function newNumbers(after: string, source: string) {
  const nums = after.match(/\d+/g) ?? [];
  return nums.filter((n) => !source.includes(n));
}

async function callClaude<T extends z.ZodType>(
  projectId: string,
  type: string,
  schema: T,
  system: string,
  content: string,
  opts: { model?: string; effort?: "low" | "medium" | "high"; maxTokens?: number } = {},
): Promise<z.infer<T> | null> {
  const model = opts.model ?? claudeModel();
  const key = `${type}:${Date.now()}`;
  if (!hasClaudeCredentials()) {
    await db.job.create({ data: { projectId, type, key, status: "fallback", error: "no Claude key" } });
    return null;
  }
  try {
    const res = await new Anthropic().beta.messages
      .stream({
        model,
        max_tokens: opts.maxTokens ?? 16000,
        thinking: { type: "adaptive" },
        output_config: { effort: opts.effort ?? "medium", format: betaZodOutputFormat(schema) },
        system,
        messages: [{ role: "user", content }],
      })
      .finalMessage();
    const ok = res.stop_reason !== "refusal" && res.parsed_output != null;
    await db.job.create({
      data: {
        projectId,
        type,
        key,
        status: ok ? "done" : "fallback",
        model: res.model,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
        error: ok ? null : `stop_reason=${res.stop_reason}`,
      },
    });
    return ok ? (res.parsed_output as z.infer<T>) : null;
  } catch (error) {
    await db.job.create({ data: { projectId, type, key, status: "failed", model, error: describeError(error) } });
    return null;
  }
}

/** False, and nothing written: the customer erased the story meanwhile (the work under way then stops). */
async function setStatus(projectId: string, status: string, stage = 5): Promise<boolean> {
  return (await db.project.updateMany({ where: { id: projectId, erasedAt: null }, data: { status, stage } })).count > 0;
}

// --- ① 이야기: the topic ---------------------------------------------------

const TopicSchema = z.object({
  topic: z.string(),
  rest: z.string(),
});

/** The candidate topic from what the customer said or wrote ("이렇게 받아 적었어요"). */
export async function heardTopic(projectId: string, tellingId: string) {
  const t = await db.telling.findUniqueOrThrow({ where: { id: tellingId } });
  const said = (t.text ?? "").trim();
  if (!said) return null;
  let topic = said;
  let rest = "";
  if (said.length > 30) {
    const out = await callClaude(
      projectId,
      "topic",
      TopicSchema,
      `고객(어르신)이 "오늘 이야기할 주제를 말씀해 주세요"에 답한 말을 받아 적은 글입니다.
- topic: 주제를 한 줄(25자 안쪽)로. 고객이 쓴 낱말을 그대로 쓰고 새 말을 보태지 않습니다. 따옴표 없이.
- rest: 주제를 넘어 이야기 본론까지 길게 말한 부분이 있으면 그 부분을 받아 적은 그대로(고치지 말고). 없으면 빈 글.`,
      said,
      { model: fixModel(), effort: "low", maxTokens: 2000 },
    );
    topic = out?.topic?.trim() || splitSentences(said)[0]?.slice(0, 40) || said.slice(0, 40);
    rest = out?.rest?.trim() ?? "";
  }
  topic = topic.replace(/^["'“‘]|["'”’.]$/g, "").trim();
  await db.scopeItem.upsert({
    where: { projectId_key: { projectId, key: "what" } },
    update: { value: topic, source: "heard", confirmed: false },
    create: { projectId, key: "what", value: topic, source: "heard" },
  });
  // Long talk is not thrown away: it becomes the first part of the story (design v4 §2).
  if (rest) {
    await db.telling.create({
      data: { projectId, participantId: t.participantId, kind: "text", part: "story", text: rest, transcribed: t.transcribed, sttProvider: t.sttProvider },
    });
  }
  return topic;
}

const NameSchema = z.object({ topic: z.string() });

/** v4: the story's title, from what the customer said or wrote. Short, in their own words. Falls back to the first words. */
export async function nameTopic(projectId: string, story: string) {
  const text = story.trim();
  let topic = "";
  try {
    const out = await callClaude(
      projectId,
      "topic",
      NameSchema,
      `어르신이 말하거나 쓴 이야기입니다. 이 이야기의 제목을 한 줄로 정합니다.
- topic: 20자 안쪽. 이야기에 나온 낱말을 그대로 쓰고, 없는 내용이나 꾸미는 말을 보태지 않습니다. 따옴표·마침표 없이.
- 예: "처음 미국에 온 날", "아버지의 자전거", "자식들에게 하고 싶은 말"`,
      text.slice(0, 12000),
      { model: fixModel(), effort: "low", maxTokens: 1000 },
    );
    topic = out?.topic?.trim() ?? "";
  } catch {
    // the title must never stop the story
  }
  topic = (topic || splitSentences(text)[0] || "나의 이야기").replace(/^["'“‘]|["'”’.]$/g, "").trim().slice(0, 40);
  if (!(await db.project.updateMany({ where: { id: projectId, erasedAt: null }, data: { topic } })).count) return topic; // erased meanwhile
  await db.scopeItem.upsert({
    where: { projectId_key: { projectId, key: "what" } },
    update: { value: topic, source: "heard", confirmed: true },
    create: { projectId, key: "what", value: topic, source: "heard", confirmed: true },
  });
  await db.scopeItem.upsert({
    where: { projectId_key: { projectId, key: "form" } },
    update: { value: "YouTube 영상", confirmed: true },
    create: { projectId, key: "form", value: "YouTube 영상", source: "answered", confirmed: true },
  });
  await logEvent(projectId, "topic", { topic, named: "from_story" });
  return topic;
}

// --- ② A1/A2: hearing and unclear spots (DEC-014) ----------------------------

const UnclearSchema = z.object({
  spots: z.array(
    z.object({
      ref: z.string(),
      heard: z.string(),
      sentence: z.string(),
      whole: z.boolean(),
    }),
  ),
});

const storyTellings = (projectId: string) =>
  db.telling.findMany({ where: { projectId, part: "story", excluded: false }, orderBy: { createdAt: "asc" } });

/** "다 했어요, 글로 만들어 주세요": make sure everything is text, then find what was not heard well. Background. */
export async function startHearing(projectId: string) {
  if (!(await setStatus(projectId, "hearing"))) return;
  try {
    for (const t of await storyTellings(projectId)) {
      if (t.kind === "voice" && !t.text) await transcribeTelling(t.id);
    }
    const tellings = await storyTellings(projectId);
    if (tellings.some((t) => t.kind === "voice" && !t.text)) {
      if (!(await setStatus(projectId, "hearing_failed"))) return;
      await logEvent(projectId, "hearing_failed", { reason: "transcription" });
      return;
    }
    if (!tellings.some((t) => t.text?.trim())) {
      // C8 (Tim 2026-12-13): the story screen says why it came back (no sound was heard)
      await logEvent(projectId, "hearing_empty", {});
      await setStatus(projectId, "telling", 1);
      return;
    }
    // Tim 2026-12-04: v4 has no topic page — the topic is named from the story itself
    if (!(await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { topic: true } })).topic) {
      await nameTopic(projectId, tellings.map((t) => t.text ?? "").join("\n\n"));
    }
    await db.unclearSpot.deleteMany({ where: { projectId, status: "open" } });
    // Tim 2026-12-11 이야기 넣기: no "잘 안 들린 곳" questions — a wrong subtitle is fixed at 영상 확인
    if (oneStep(await db.project.findUniqueOrThrow({ where: { id: projectId } }))) return await makeOwn(projectId);
    const voices = tellings.filter((t) => t.kind === "voice" && t.text);
    const spots: { tellingId: string; heard: string; sentence: string; whole: boolean }[] = [];
    if (voices.length) {
      const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
      const content = [
        `주제: ${project.topic ?? ""}`,
        ...voices.map((t, i) => {
          const unsure = (Array.isArray(t.words) ? (t.words as Unsure[]) : []).map((u) => `${u.t}(${Math.round(u.p * 100)}%)`);
          return `[V${i + 1}] ${t.text}\n받아쓰기가 자신 없던 조각: ${unsure.length ? unsure.join(", ") : "(정보 없음)"}`;
        }),
      ].join("\n\n");
      const out = await callClaude(
        projectId,
        "unclear",
        UnclearSchema,
        `어르신이 말한 녹음을 받아쓴 글입니다. 고객에게 "이렇게 들렸어요. 맞나요?"라고 확인할 곳을 고릅니다.
- 받아쓰기가 잘못 들었을 것 같은 낱말: 자신 없던 조각이거나, 앞뒤 뜻으로 보아 이상한 낱말·이름·숫자.
- 문장이 통째로 알아들을 수 없게 받아써진 곳은 whole=true.
- 뜻에 중요한 것(사람 이름, 장소, 숫자, 핵심 낱말)부터, 많아야 ${UNCLEAR_MAX}곳. 확실히 맞는 곳은 넣지 않습니다. 없으면 빈 목록.
- ref: V1, V2 … 어느 녹음인지. heard: 받아쓴 글에 있는 그대로의 낱말(whole이면 문장 전체). sentence: 그 낱말이 든 문장을 받아쓴 그대로.`,
        content,
        { effort: "medium", maxTokens: 6000 },
      );
      for (const s of out?.spots ?? []) {
        const t = voices[Number(s.ref.replace(/\D/g, "")) - 1];
        if (!t?.text || !s.sentence || !t.text.includes(s.sentence.trim()) || (!s.whole && !s.sentence.includes(s.heard))) continue;
        spots.push({ tellingId: t.id, heard: s.whole ? s.sentence.trim() : s.heard.trim(), sentence: s.sentence.trim(), whole: s.whole });
      }
    }
    if (spots.length) {
      const voiceMap = new Map(voices.map((v) => [v.id, v]));
      await db.unclearSpot.createMany({
        data: spots.slice(0, UNCLEAR_MAX).map((s, order) => {
          const t = voiceMap.get(s.tellingId)!;
          const at = t.text!.indexOf(s.sentence);
          const dur = t.durationSec ?? 0;
          const mid = dur && at >= 0 ? (dur * (at + s.sentence.length / 2)) / t.text!.length : null;
          return {
            projectId,
            tellingId: s.tellingId,
            order,
            heard: s.heard,
            sentence: s.sentence,
            whole: s.whole,
            startSec: mid == null ? null : Math.max(0, mid - 4),
            endSec: mid == null ? null : Math.min(dur, mid + 4),
          };
        }),
      });
      await setStatus(projectId, "unclear");
      await logEvent(projectId, "unclear_found", { count: spots.length });
    } else {
      await makeOwn(projectId);
    }
  } catch (error) {
    if (!(await setStatus(projectId, "hearing_failed"))) return;
    await logEvent(projectId, "hearing_failed", { error: describeError(error) });
  }
}

/** The customer answered one unclear spot. When all are answered the own text is made. */
export async function answerUnclear(projectId: string, spotId: string, answer: "ok" | "removed" | { fixed: string }) {
  const spot = await db.unclearSpot.findFirst({ where: { id: spotId, projectId, status: "open" } });
  if (!spot) return;
  await db.unclearSpot.update({
    where: { id: spot.id },
    data: typeof answer === "string" ? { status: answer } : { status: "fixed", fixedText: answer.fixed.trim() },
  });
  const open = await db.unclearSpot.count({ where: { projectId, status: "open" } });
  if (!open) await setStatus(projectId, "own_making");
}

/** The story as the customer confirmed it: transcripts with the unclear spots answered. */
async function confirmedSource(projectId: string) {
  const [tellings, spots] = await Promise.all([
    storyTellings(projectId),
    db.unclearSpot.findMany({ where: { projectId, status: { in: ["fixed", "removed"] } } }),
  ]);
  return tellings
    .filter((t) => t.text?.trim())
    .map((t) => {
      let text = t.text!;
      for (const s of spots.filter((x) => x.tellingId === t.id)) {
        const fixed = s.status === "removed" ? "" : s.whole ? (s.fixedText ?? "") : s.sentence.replace(s.heard, s.fixedText ?? s.heard);
        text = text.replace(s.sentence, fixed);
      }
      return text.replace(/\s{2,}/g, " ").trim();
    })
    .filter(Boolean)
    .join("\n\n");
}

// --- ② B1: own words (말씀 그대로) -------------------------------------------

const TextSchema = z.object({
  paragraphs: z.array(z.array(z.string())),
  note: z.string(),
});

async function newDraft(projectId: string, kind: "own" | "polished", title: string, paras: Sentence[][], aiNote: string | null, checks: object[]) {
  return db.$transaction(async (tx) => {
    // the story's row is held: an erase waits for this version (and deletes it), or came first (then no words are written)
    if (!(await tx.project.updateMany({ where: { id: projectId, erasedAt: null }, data: { updatedAt: new Date() } })).count) throw new Error("the story was erased");
    const last = await tx.draft.findFirst({ where: { projectId }, orderBy: { version: "desc" } });
    return tx.draft.create({
      data: {
        projectId,
        version: (last?.version ?? 0) + 1,
        kind,
        status: "generating",
        createdBy: "ai",
        title,
        aiNote,
        checks,
        paragraphs: {
          create: paras.map((sent, order) => ({
            order,
            heading: "",
            text: sent.map((x) => x.s).join(" "),
            sentences: sent,
            sources: [],
            showingIds: [],
            changed: sent.some((x) => x.y),
          })),
        },
      },
    });
  });
}

/** Own words, only fillers and repeats taken out (DEC-016 3절 1). Background. */
export async function makeOwn(projectId: string) {
  if (!(await setStatus(projectId, "own_making"))) return;
  try {
    const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
    const source = await confirmedSource(projectId);
    const one = oneStep(project);
    const written = one && !(await db.telling.count({ where: { projectId, part: "story", excluded: false, kind: "voice" } }));
    const out = await callClaude(
      projectId,
      "own_text",
      TextSchema,
      written
        ? `어르신이 직접 쓴 글을 성우가 소리 내어 읽을 대본으로 정리합니다.
- 하는 일은 딱 세 가지: ① 맞춤법·띄어쓰기 고치기 ② 문장부호를 넣고 문장과 문단을 나누기 ③ 숫자·연도·단위를 읽는 대로 바르게 쓰기(뜻은 그대로).
- 낱말, 순서, 말투, 사투리, 높임은 바꾸지 않습니다. 새 낱말을 보태거나 빼지 않습니다. 문장을 다듬거나 순서를 옮기지 않습니다.
- paragraphs: 문단마다 문장 목록. note: 빈 글.`
        : `어르신이 말한 것을 받아쓴 글을 "말씀 그대로"의 읽을 수 있는 글로 정리합니다.
- 하는 일은 딱 세 가지: ① "음", "그러니까", "뭐", "저기" 같은 군말 빼기 ② 같은 말을 바로 되풀이한 것("제대로, 제대로")은 한 번만 ③ 문장부호를 넣고 문장과 문단을 나누기.
- 낱말, 순서, 말투, 사투리, 높임은 바꾸지 않습니다. 새 낱말을 보태지 않습니다. 문장을 다듬거나 순서를 옮기지 않습니다.
- paragraphs: 문단마다 문장 목록. note: 빈 글.`,
      `주제: ${project.topic ?? ""}\n\n${source}`,
      { model: fixModel(), effort: "low", maxTokens: 16000 },
    );
    let paras: Sentence[][] = (out?.paragraphs ?? []).map((p) => p.map((s) => s.trim()).filter(Boolean).map((s) => ({ s }))).filter((p) => p.length);
    // Automatic check: the own text may only use the customer's own words. Otherwise use the plain transcript.
    const weak = paras.flat().filter((x) => coverage(x.s, source) < 0.8);
    const checks = [{ name: "말씀 그대로", ok: paras.length > 0 && weak.length === 0, detail: weak.length ? `원래 말씀에 없는 말이 많은 문장 ${weak.length}개 → 받아쓴 글로 바꿈` : "" }];
    if (!paras.length || weak.length) {
      paras = source.split(/\n{2,}/).map((p) => splitSentences(p).map((s) => ({ s }))).filter((p) => p.length);
    }
    const d = await newDraft(projectId, "own", project.topic ?? "", paras, null, checks);
    await db.draft.update({ where: { id: d.id }, data: { status: "customer_review" } });
    if (!(await setStatus(projectId, "own_review"))) return;
    await logEvent(projectId, "own_text_ready", { draftId: d.id, checksOk: checks[0].ok });
    if (one) {
      // Tim 2026-12-11 이야기 넣기: no review — the script is decided at once and 4 영상 준비 opens.
      // If it cannot be (too long), the customer sees the text (own_review) as before.
      try {
        await approveText(projectId, "own");
        await logEvent(projectId, "one_step_script", { draftId: d.id, written });
      } catch (error) {
        await logEvent(projectId, "one_step_script_failed", { error: describeError(error) });
      }
    }
  } catch (error) {
    if (!(await setStatus(projectId, "hearing_failed"))) return;
    await logEvent(projectId, "own_text_failed", { error: describeError(error) });
  }
}

// --- ② A3/B2: polished text (AI가 다듬은 글) ---------------------------------

const POLISH_SYSTEM = `당신은 SayAndKeep의 글 다듬는 사람입니다. 어르신이 말한 "말씀 그대로의 글"을 YouTube 영상 내레이션으로 읽힐 글로 다듬습니다.
가장 중요한 원칙
- 말씀에 있는 것만 씁니다. 말하지 않은 사건, 사람, 이름, 연도, 숫자, 장소, 감정, 교훈을 지어내지 않습니다.
- 고객의 말투와 1인칭을 그대로 둡니다(반말이면 반말). 문학적으로 부풀리지 않습니다.
- 하는 일: 같은 말 한 번만, 흩어진 이야기 순서 정리, 너무 긴 문장 나누기, 듣기 좋게 문장 다듬기.
- 영상 길이에 맞게 분량을 맞춥니다(소리 내어 읽기 1초에 5글자쯤). 짧은 이야기는 짧게 둡니다.
형식
- paragraphs: 문단마다 문장 목록(문단 2~5문장).
- note: 고객에게 보여 줄 "AI가 한 일"을 한두 문장, 쉬운 존댓말로. 초·분 같은 숫자나 "영상 길이" 이야기는 쓰지 않습니다. "더 들려주시면" 같은 제안도 하지 않습니다(DEC-010). 예: "말씀 순서를 정리하고 같은 말은 한 번만 넣었어요. 말투는 그대로예요."`;

/** "AI가 다듬어 주세요" (DEC-016). Background. Tim's switch decides who sees it first (DEC-012 5절 3). */
export async function polish(projectId: string) {
  if (!(await setStatus(projectId, "polishing"))) return;
  try {
    const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
    const own = await db.draft.findFirst({
      where: { projectId, kind: "own" },
      orderBy: { version: "desc" },
      include: { paragraphs: { orderBy: { order: "asc" } } },
    });
    if (!own) throw new Error("no own text");
    const ownText = own.paragraphs.map((p) => p.text).join("\n\n");
    const out = await callClaude(
      projectId,
      "polish",
      TextSchema,
      POLISH_SYSTEM,
      `주제: ${project.topic ?? ""}\n영상 길이: 약 ${project.targetSec}초\n\n말씀 그대로의 글:\n${ownText}`,
      { effort: "high", maxTokens: 24000 },
    );
    const paras: Sentence[][] = (out?.paragraphs ?? []).map((p) => p.map((s) => s.trim()).filter(Boolean).map((s) => ({ s }))).filter((p) => p.length);
    if (!paras.length) throw new Error("다듬은 글을 만들지 못했습니다.");
    const extra = paras.flat().filter((x) => newNumbers(x.s, ownText).length);
    const checks = [{ name: "없던 숫자", ok: !extra.length, detail: extra.map((x) => x.s).join(" / ").slice(0, 300) }];
    const d = await newDraft(projectId, "polished", project.topic ?? "", paras, out?.note?.trim() || null, checks);
    // Tim 2026-12-04: v4 customers see the polished text at once (they can edit it themselves); the check stays on the admin page.
    const toTim = project.making !== "v4" && (project.gateDraft || !checks[0].ok);
    await db.draft.update({ where: { id: d.id }, data: { status: toTim ? "tim_review" : "customer_review" } });
    if (!(await setStatus(projectId, toTim ? "draft_tim_review" : "draft_customer_review"))) return;
    await logEvent(projectId, "polished_ready", { draftId: d.id, to: toTim ? "tim" : "customer" });
  } catch (error) {
    if (!(await setStatus(projectId, "draft_failed"))) return;
    await logEvent(projectId, "polish_failed", { error: describeError(error) });
  }
}

/**
 * Tim 2026-12-04: the customer edits the text by hand (own words on B1, the polished text on B2).
 * A changed text becomes a new version made by the customer; the old one is kept (superseded).
 * Paragraphs are separated by an empty line. Returns true when something changed.
 */
export async function saveCustomerEdit(projectId: string, kind: "own" | "polished", text: string) {
  const cur = await readingText(projectId);
  if (!cur || cur.kind !== kind) return false;
  const t = text.replace(/\r/g, "").trim().slice(0, 20000);
  const norm = (x: string) => x.replace(/\s+/g, " ").trim();
  if (!t || norm(t) === norm(cur.paragraphs.map((p) => p.text).join(" "))) return false;
  const paras: Sentence[][] = t
    .split(/\n\s*\n/)
    .map((p) => splitSentences(p.replace(/\s*\n\s*/g, " ")).map((s) => ({ s })))
    .filter((p) => p.length);
  if (!paras.length) return false;
  const d = await newDraft(projectId, kind, cur.title, paras, cur.aiNote, [{ name: "고객이 직접 고침", ok: true, detail: "" }]);
  await db.$transaction([
    db.draft.update({ where: { id: cur.id }, data: { status: "superseded" } }),
    db.draft.update({ where: { id: d.id }, data: { status: "customer_review", createdBy: "customer" } }),
  ]);
  await logEvent(projectId, "customer_edited_text", { kind, from: cur.version, to: d.version });
  return true;
}

/** The draft the customer is reading now. */
export async function readingText(projectId: string) {
  return db.draft.findFirst({
    where: { projectId, status: "customer_review" },
    orderBy: { version: "desc" },
    include: { paragraphs: { orderBy: { order: "asc" } } },
  });
}

// --- ② E: decide ---------------------------------------------------------------

/** "…정할까요?" → the chosen text is fixed and the video scenario starts (stage 6). */
export async function approveText(projectId: string, kind: "own" | "polished") {
  const draft = await db.draft.findFirst({
    where: { projectId, kind, status: { in: ["customer_review", "superseded"] } },
    orderBy: { version: "desc" },
  });
  if (!draft) throw new Error("정할 글이 없어요.");
  // DEC-039: about how long the video will be; longer than the length paid for → ask first
  // (a longer length for the difference / two stories / shorten). The length screen says how long it is.
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const paras = await db.draftParagraph.findMany({ where: { draftId: draft.id } });
  const sec = readSeconds(paras.map((p) => p.text).join(" "));
  const long = !project.steps7 && sec > project.targetSec + LENGTH_SLACK_SEC;
  // DEC-043: a 7-step story pays by the script length (3 to 10 minutes) — no length question; past 10 minutes it is shortened first
  // a copy of a kept part (keepFromId) may read up to KEEP_TEXT_MAX_SEC: its recordings were within 10 minutes and the price stops there
  if (project.steps7 && sec > (project.keepFromId ? KEEP_TEXT_MAX_SEC : MAX_SCRIPT_SEC + LENGTH_SLACK_SEC)) throw new Error("영상은 10분까지 만들어요. 글을 조금 줄여 주세요.");
  const fit = project.steps7 ? { targetSec: Math.min(MAX_SCRIPT_SEC, Math.max(MIN_SCRIPT_SEC, sec)), ...aiLimits(Math.min(MAX_SEC, sec)) } : {};
  await db.$transaction([
    db.draft.updateMany({ where: { projectId, id: { not: draft.id }, status: { in: ["customer_review", "tim_review", "parked"] } }, data: { status: "superseded" } }),
    db.draft.update({ where: { id: draft.id }, data: { status: "approved", approvedAt: new Date() } }),
    db.project.update({ where: { id: projectId, erasedAt: null }, data: { textMode: kind, stage: 6, ...fit, status: long ? "scenario_length" : afterText(project) } }),
  ]);
  await logEvent(projectId, "draft_approved", { version: draft.version, kind, estSec: sec, targetSec: project.targetSec });
}

/** A text fits a length when it reads at most this much longer (a few sentences). */
export const LENGTH_SLACK_SEC = 20;

type Para = { heading: string; text: string; sentences: unknown; sources: unknown; showingIds: unknown };
const copyParas = (ps: Para[]) =>
  ps.map((x, order) => ({ order, heading: x.heading, text: x.text, sentences: (x.sentences ?? undefined) as object | undefined, sources: (x.sources ?? []) as object, showingIds: (x.showingIds ?? []) as object, changed: false }));

/** Where the text splits for "두 편으로": as many whole paragraphs as fit the paid length (at least one). */
export function splitPoint(paras: { text: string }[], limitSec: number) {
  let used = 0;
  let cut = 0;
  for (const x of paras) {
    const s = readSeconds(x.text);
    if (cut > 0 && used + s > limitSec) break;
    used += s;
    cut++;
  }
  return { cut, firstSec: used, restSec: readSeconds(paras.slice(cut).map((x) => x.text).join(" ")) };
}

/**
 * DEC-039 "두 편으로 나눌게요": this story keeps the paragraphs that fit its paid length and goes on.
 * The rest becomes a new story of the same service, its text already approved, waiting for its own payment
 * (내 이야기 → 결제하기). Returns the new story's id, or null when there is nothing to move.
 */
export async function splitStory(projectId: string) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (p.status !== "scenario_length" || !p.accountId) return null;
  const draft = await db.draft.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } });
  if (!draft) return null;
  const { cut, firstSec, restSec } = splitPoint(draft.paragraphs, p.targetSec + LENGTH_SLACK_SEC);
  if (cut >= draft.paragraphs.length) return null;
  const n = await db.project.updateMany({ where: { id: projectId, status: "scenario_length" }, data: { status: afterText(p) } });
  if (!n.count) return null;
  // this story: the first part as a new approved version
  const last = await db.draft.findFirst({ where: { projectId }, orderBy: { version: "desc" } });
  await db.$transaction([
    db.draft.update({ where: { id: draft.id }, data: { status: "superseded" } }),
    db.draft.create({
      data: {
        projectId, version: (last?.version ?? 0) + 1, kind: draft.kind, status: "approved", approvedAt: new Date(), createdBy: "ai",
        title: draft.title, aiNote: "두 편으로 나눈 앞부분이에요.", checks: [], paragraphs: { create: copyParas(draft.paragraphs.slice(0, cut)) },
      },
    }),
  ]);
  // the next story: the rest, approved, same service; over 9 minutes it asks again after it is paid
  const sec = lengthFor(restSec) ?? MAX_SEC;
  const next = await createStory(p.accountId, { videoKind: p.videoKind === "talking" ? "talking" : "pictures", targetSec: sec, ...aiLimits(sec) });
  await db.project.update({
    where: { id: next.id },
    data: {
      topic: `${p.topic ?? "나의 이야기"} (2편)`, textMode: p.textMode, making: p.making, stage: 6,
      status: restSec > sec + LENGTH_SLACK_SEC ? "scenario_length" : afterText(p),
    },
  });
  await db.draft.create({
    data: {
      projectId: next.id, version: 1, kind: draft.kind, status: "approved", approvedAt: new Date(), createdBy: "ai",
      title: draft.title, aiNote: `‘${p.topic ?? "나의 이야기"}’에서 나눈 뒷부분이에요.`, checks: [], paragraphs: { create: copyParas(draft.paragraphs.slice(cut)) },
    },
  });
  await logEvent(next.id, "service_chosen", { kind: p.videoKind, sec, from: projectId });
  await openStoryPayment(p.accountId, next.id);
  await logEvent(projectId, "length_choice", { choice: "split", firstSec, restSec, next: next.id });
  return next.id;
}

/** DEC-022: one story's recordings — a notice after 15 minutes, no more after 30. */
export const RECORD_NOTICE_SEC = 15 * 60;
export const RECORD_MAX_SEC = 30 * 60;
export async function storySeconds(projectId: string) {
  const r = await db.telling.aggregate({ where: { projectId, kind: "voice", part: "story", excluded: false }, _sum: { durationSec: true } });
  return r._sum.durationSec ?? 0;
}

/** Only when the scenario is really due (not while the length question is open). */
export async function startScenario(projectId: string) {
  const p = await db.project.findUnique({ where: { id: projectId } });
  if (p?.status !== "scenario_generating") return;
  await generateScenario(projectId);
}

/** Design v4: after the text comes the look (style · photo · final confirm; ② talking: photo · final confirm); v9 goes straight to the scenario. */
const afterText = (p: { making: string; videoKind?: string; steps7?: boolean }) =>
  // DEC-044/045: 7-step stories have no look to pick — straight to 3 대본 녹음 · 4 영상 준비 (both on look_confirm)
  p.steps7 ? "look_confirm" : p.making === "v4" ? (p.videoKind === "talking" ? "look_photo" : "look_style") : "scenario_generating";

/** DEC-021/039 "N분으로 줄여 주세요" — the scenario keeps to the length paid for (targetSec). */
export async function keepShort(projectId: string) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const n = await db.project.updateMany({ where: { id: projectId, status: "scenario_length" }, data: { status: afterText(p) } });
  if (n.count) await logEvent(projectId, "length_choice", { choice: "short" });
  return n.count > 0;
}

/** After "긴 이야기" is paid: on to the scenario (6 minutes). */
export async function afterLongPaid(projectId: string) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const n = await db.project.updateMany({ where: { id: projectId, status: "scenario_length" }, data: { status: afterText(p) } });
  if (n.count) await logEvent(projectId, "length_choice", { choice: "long" });
  return n.count > 0;
}

/** 잘 안 들린 곳: back to the one before (it can be answered again); from the first one, back to telling. */
export async function backFromUnclear(projectId: string) {
  const spots = await db.unclearSpot.findMany({ where: { projectId }, orderBy: { order: "asc" } });
  const open = spots.findIndex((x) => x.status === "open");
  const prev = open > 0 ? spots[open - 1] : open < 0 ? spots[spots.length - 1] : null;
  if (prev) {
    await db.unclearSpot.update({ where: { id: prev.id }, data: { status: "open", fixedText: null } });
    await setStatus(projectId, "unclear");
  } else {
    await db.unclearSpot.deleteMany({ where: { projectId } });
    await setStatus(projectId, "telling", 1);
  }
  await logEvent(projectId, "back", { to: prev ? "unclear" : "telling" });
}

/** 말씀하신 글 → 본론: tell more. The own text is made again afterwards. */
export async function backToTelling(projectId: string) {
  await db.draft.updateMany({ where: { projectId, status: { in: ["customer_review", "parked"] } }, data: { status: "superseded" } });
  await db.unclearSpot.deleteMany({ where: { projectId } });
  await setStatus(projectId, "telling", 1);
  await logEvent(projectId, "back", { to: "telling" });
}

/** 다듬은 글 → 말씀하신 글. The polished text is kept aside, so choosing "AI가 다듬어 주세요" again brings it back. */
export async function backToOwn(projectId: string) {
  await db.draft.updateMany({ where: { projectId, kind: "polished", status: { in: ["customer_review", "tim_review"] } }, data: { status: "parked" } });
  const own = await db.draft.findFirst({ where: { projectId, kind: "own" }, orderBy: { version: "desc" } });
  if (own) await db.draft.update({ where: { id: own.id }, data: { status: "customer_review" } });
  await setStatus(projectId, "own_review");
  await logEvent(projectId, "back", { to: "own" });
}

/** The polished text kept aside by backToOwn, if any. */
export async function unparkPolished(projectId: string) {
  const d = await db.draft.findFirst({ where: { projectId, kind: "polished", status: "parked" }, orderBy: { version: "desc" } });
  if (!d) return false;
  await db.draft.update({ where: { id: d.id }, data: { status: "customer_review" } });
  await setStatus(projectId, "draft_customer_review");
  return true;
}

/** The decided script with its paragraphs, read once per screen (A7 확인 and the step rows both show it). Not for actions. */
export const approvedDraftOnce = cache((projectId: string) => db.draft.findFirst({ where: { projectId: projectId, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } }));
