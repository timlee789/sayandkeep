import { customerVoice } from "./reader";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { gather, MAX_RETRIES, norm, type CheckResult, type Material } from "./draft";

/**
 * Stage 6 (DEC-007, 영상 제작 준비 단계 설계 v1 §2): turn the confirmed story
 * text into a video scenario — the narration script and a scene table. The
 * narration is copied from the confirmed text (nothing new is written); each
 * scene says what is heard, what is seen and how it could be shown. How each
 * scene is really shown is decided with the customer in stage 7.
 */

export const METHODS = ["customer_media", "shoot", "ai_image", "ai_video", "title_card"] as const;
export type Method = (typeof METHODS)[number];
export const METHOD_LABEL: Record<Method, string> = {
  customer_media: "보여 주신 사진·영상",
  shoot: "새로 찍기",
  ai_image: "AI 그림",
  ai_video: "AI 짧은 영상",
  title_card: "글자 화면",
};
export const SOUND_LABEL: Record<string, string> = {
  narration: "내레이션",
  original: "어르신 실제 목소리",
  music: "음악만",
};

/** Korean narration speed for the length estimate (syllables per second, calm reading). */
const SYLLABLES_PER_SEC = 4;
const OVER_TARGET_SEC = 20;

const ScenarioSchema = z.object({
  scenes: z.array(
    z.object({
      paragraphRefs: z.array(z.string()),
      narration: z.string(),
      sound: z.enum(["narration", "original", "music"]),
      originalRef: z.string().nullable(),
      originalQuote: z.string().nullable(),
      visual: z.string(),
      method: z.enum(METHODS),
      showingRefs: z.array(z.string()),
      durationSec: z.number(),
      face: z.enum(["close", "far", "none"]),
    }),
  ),
});
type ScenarioOut = z.infer<typeof ScenarioSchema>;

const SYSTEM = `당신은 SayAndKeep의 영상 구성 작가입니다. 고객(주로 어르신)이 확정한 이야기 글로 짧은 영상의 시나리오를 만듭니다. 영상은 고객 본인이 대본을 읽어 녹음한 내레이션과 사진·영상 장면으로 만들어집니다.

원칙
- narration(들릴 말)은 확정된 이야기 글(story)의 문장을 그대로 옮깁니다. 문장을 고르거나 빼는 것은 되지만, 새 문장을 쓰거나 문장을 바꾸지 않습니다. 장면 하나에 1~3문장.
- 고객이 실제로 녹음한 목소리(voice_recordings)에 장면에 딱 맞는 말이 있으면 sound를 "original"로 하고, originalRef(V1 …)와 그 녹음의 글에서 그대로 옮긴 originalQuote를 적을 수 있습니다. 진짜 목소리는 영상에서 가장 귀합니다. 영상 전체에서 1~3번이면 충분합니다. 이때 narration은 비워도 됩니다.
- 여는 장면과 맺는 장면은 sound "music"과 글자 화면(title_card)을 쓸 수 있습니다 (제목, 연도·장소 소개). 이때 narration은 비웁니다.
- visual(보일 것)은 한두 문장으로 구체적으로: 장소, 시간, 물건, 분위기. 고객 이야기에 있는 것만. 고객이 그대로 읽으므로 화면에 보이는 것만 적고, 제작 메모("연도는 넣지 않습니다" 같은 말)는 쓰지 않습니다.
- method(보여 줄 방법 제안)는 이 순서로 고릅니다: 맞는 고객 자료(photos의 "사용 가능")가 있으면 customer_media와 showingRefs → 지금도 찍을 수 있는 것(장소, 가게, 물건, 손, 지금 모습)이면 shoot → 찍을 수 없는 과거 장면이나 분위기면 ai_image (움직임이 꼭 필요할 때만 ai_video) → 소개·쉼이면 title_card.
- AI 장면(ai_image, ai_video)의 visual에는 실제 사람의 얼굴을 알아볼 수 있게 그리는 내용을 쓰지 않습니다. 사람은 뒷모습, 손, 멀리 있는 모습, 실루엣으로. 돌아가신 분은 그리지 않습니다.
- 고객이 빼 달라고 한 내용(leave_out)은 들릴 말에도 보일 것에도 넣지 않습니다.
- 고객이 정하지 못한 사실(unresolved, 예: 연도)은 글자 화면이나 보일 것에서도 단정하지 않습니다. 글자 화면에는 고객이 고른 제목(title)이나 확정 글에 있는 말만 씁니다.
- durationSec은 그 장면의 길이(초). 내레이션은 1초에 4글자쯤으로 잡고 앞뒤로 1~2초 여유. 글자 화면·음악 장면은 3~5초.
- 전체 길이는 target_seconds를 넘지 않게. 이야기가 짧으면 영상도 짧게 둡니다 (억지로 늘리지 않음).
- paragraphRefs에는 그 장면의 근거 문단(P1 …)을 적습니다. 글자 화면도 근거 문단을 적습니다.
- 외래어와 이모지를 쓰지 않습니다.
- face는 그림에서 주인공(고객 본인) 얼굴이 얼마나 크게 보이는지: 가슴 위나 가까운 옆얼굴이면 "close", 뒷모습·멀리·작게면 "far", 주인공이 없거나 손만 보이면 "none". 글자 화면은 "none".`;

/**
 * Design v4 (DEC-033~037): every scene is a picture in the customer's chosen style, the main
 * character is drawn from a character card (the customer agreed in A7), no customer photos or clips.
 */
const SYSTEM_V4 = SYSTEM.replace(
  "영상은 고객 본인이 대본을 읽어 녹음한 내레이션과 사진·영상 장면으로 만들어집니다.",
  "영상은 성우가 읽는 내레이션과, 모든 장면을 같은 그림체로 그린 그림으로 만들어집니다. 고객의 사진이나 영상은 장면에 쓰지 않습니다.",
)
  .replace(
    /- method\(보여 줄 방법 제안\)[^\n]*/,
    "- method는 ai_image(그림)가 기본입니다. 바람·빛·물결처럼 조용한 움직임이 어울리는 장면 3개까지 ai_video로 합니다. ai_video는 고개를 든 인물이 아닌 장면(앉아 있는 뒷모습, 걷는 뒷모습, 풍경)에서만 고릅니다. 여는 장면과 맺는 장면은 title_card를 쓸 수 있습니다. customer_media와 shoot는 쓰지 않고, showingRefs는 비웁니다.",
  )
  .replace(
    /- AI 장면\(ai_image, ai_video\)의 visual에는[^\n]*/,
    "- 주인공(고객 본인)은 그림에 나와도 됩니다. 얼굴이 크게 보이는 장면(face \"close\")은 영상 전체에서 2~4개면 충분합니다. 다른 사람(가족 등)은 얼굴을 작게, 뒷모습이나 멀리 그립니다. 돌아가신 분은 그리지 않습니다. 한 장면에 물건은 3개 이하로 단순하게.",
  );

/** DEC-042 D2: ① read in the customer's own voice (they read it again, or their first recording is cut per scene). */
const SYSTEM_V4_OWN = SYSTEM_V4.replace("영상은 성우가 읽는 내레이션과", "영상은 고객 본인의 목소리로 읽는 내레이션과");

/**
 * DEC-038 ② 말하는 영상: the customer reads every word (no narrator, no old recordings); each scene is a
 * photo-like background with no people (the customer's speaking face is put in the corner by code).
 */
export const SYSTEM_TALK = SYSTEM.replace(
  "영상은 고객 본인이 대본을 읽어 녹음한 내레이션과 사진·영상 장면으로 만들어집니다.",
  "영상은 고객 본인의 목소리(대본을 읽은 녹음, 또는 처음 말씀하신 녹음)와, 장면마다 사진처럼 보이는 배경 그림으로 만들어집니다. 화면 오른쪽 아래 흰 네모 안에 고객 얼굴이 말하는 모습이 나오고, 들릴 말은 화면에 큰 자막으로 나옵니다.",
)
  .replace(/- 고객이 실제로 녹음한 목소리\(voice_recordings\)[^\n]*/, "- sound는 \"narration\"입니다. 고객이 모든 문장을 직접 읽으므로 \"original\"은 쓰지 않고 originalRef, originalQuote는 null입니다.")
  .replace(
    /- method\(보여 줄 방법 제안\)[^\n]*/,
    "- method는 ai_image(사진처럼 보이는 배경 그림)입니다. 여는 장면과 맺는 장면만 title_card를 쓸 수 있습니다(sound \"music\", narration 비움). ai_video, customer_media, shoot는 쓰지 않고, showingRefs는 비웁니다.",
  )
  .replace(
    /- AI 장면\(ai_image, ai_video\)의 visual에는[^\n]*/,
    "- 배경 그림(ai_image)의 visual에는 사람을 넣지 않습니다(말하는 사람은 코드가 따로 넣음). 이야기 속 장소·풍경·물건·빛·계절을 사진처럼 구체적으로. 화면 왼쪽 가운데에 큰 자막이, 오른쪽 아래에 말하는 사람이 들어가므로 그 두 곳에는 하늘·벽·물·들판처럼 무늬가 적은 것이 오게 합니다.",
  )
  .replace(/- face는 그림에서 주인공[^\n]*/, "- face는 모두 \"none\"입니다.")
  // DEC-042 D2 (설계 2-3): longer scenes — 3 minutes is 8~12 scenes, not 36 (the background stays calmer too)
  .replace("장면 하나에 1~3문장.", "장면 하나에 2~4문장(읽어서 15~25초).");

/**
 * 7-step stories: the customer pays for the whole approved text and hears all of it (Tim does not look first).
 * The same prompts, with only the lines that let sentences go changed.
 */
const wholeText = (system: string) =>
  system
    .replace(
      "문장을 고르거나 빼는 것은 되지만, 새 문장을 쓰거나 문장을 바꾸지 않습니다.",
      "이야기 글의 모든 문장을 글의 차례대로, 하나도 빠짐없이 장면에 나누어 넣습니다. 빼는 것은 leave_out에 있는 내용뿐입니다. 같은 문장을 글에 있는 것보다 더 넣지 않고, 새 문장을 쓰거나 문장을 바꾸지 않습니다.",
    )
    .replace(
      "이때 narration은 비워도 됩니다.",
      "originalQuote가 그 자리에 올 이야기 글의 문장과 똑같을 때만 씁니다. 이때 narration은 비웁니다(그 문장은 실제 목소리로 들립니다).",
    )
    .replace(
      "- 전체 길이는 target_seconds를 넘지 않게. 이야기가 짧으면 영상도 짧게 둡니다 (억지로 늘리지 않음).",
      "- 전체 길이는 이야기 글을 따라갑니다. target_seconds는 글 전체를 읽는 데 필요한 길이입니다. 길이를 맞추려고 문장을 빼거나 줄이지 않고, 억지로 늘리지도 않습니다.\n- max_pictures가 있으면 그림이 들어가는 장면(글자 화면이 아닌 장면)은 모두 합해 그 수까지입니다. 글이 길어 모자라면 문장을 빼지 말고 한 장면에 넣는 문장을 늘립니다.",
    );

/** The system prompt for a story: ② talk, ① own voice or narrator, and the older flow. */
export function systemFor(p: { steps7: boolean; videoKind: string | null; making: string; narrationVoice: string | null }) {
  const system = p.videoKind === "talking" ? SYSTEM_TALK : p.making === "v4" ? (customerVoice(p.narrationVoice) ? SYSTEM_V4_OWN : SYSTEM_V4) : SYSTEM;
  return p.steps7 ? wholeText(system) : system;
}

export type SceneRow = {
  paragraphIds: string[];
  narration: string;
  sound: string;
  originalTellingId: string | null;
  originalQuote: string | null;
  visual: string;
  method: Method;
  showingIds: string[];
  durationSec: number;
  face: string;
};

async function material(projectId: string) {
  const m = await gather(projectId);
  const draft = await db.draft.findFirst({
    where: { projectId, status: "approved" },
    orderBy: { version: "desc" },
    include: { paragraphs: { orderBy: { order: "asc" } } },
  });
  if (!draft) throw new Error("확정된 이야기 글이 없습니다.");
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const voices = await db.telling.findMany({
    where: { projectId, kind: "voice", excluded: false, text: { not: null } },
    orderBy: { createdAt: "asc" },
  });
  const p = draft.paragraphs.map((x, i) => ({ ref: `P${i + 1}`, id: x.id, heading: x.heading, text: x.text }));
  const v = voices.map((x, i) => ({ ref: `V${i + 1}`, id: x.id, text: x.text! }));
  // how many scenes may have a picture (makeV4 turns the ones past it into empty title cards); screen C has no scene pictures
  const { screenC } = await import("./talking");
  return { m, draft, project, p, v, maxPictures: screenC(project) ? null : project.aiImageMax };
}
type ScenarioMaterial = Awaited<ReturnType<typeof material>>;

export const estimateSec = (narration: string) =>
  narration.trim() ? Math.ceil(narration.replace(/\s/g, "").length / SYLLABLES_PER_SEC) + 2 : 0;

/** 7-step stories: how long the whole text is at estimateSec's speed (targetSec counts 5 syllables a second and stops at 10 minutes). */
export const fullTextSec = (paragraphs: { text: string }[]) => estimateSec(paragraphs.map((x) => x.text).join(""));

// --- 7-step stories: every approved sentence is heard ---------------------------

const splitText = (t: string) => t.split(/(?<=[.!?。])\s+|\n+/).map((x) => x.trim()).filter((x) => norm(x));

/** A scene holds at most this much reading (the prompts' rule); past SCENE_LONG_SEC a talk take gets too long (TALK_TAKE_MAX_SEC). */
const SCENE_SEC = 25;
const SCENE_LONG_SEC = 50;
const LONG_SENTENCE = SCENE_SEC * SYLLABLES_PER_SEC;
const PIECE = 40;
const readingSec = (t: string) => Math.max(0, estimateSec(t) - 2);

/**
 * A sentence too long for one scene (spoken text without full stops) in pieces of up to about 10 seconds: at
 * commas, else between words. So one changed word costs its own piece, not the whole paragraph.
 */
function smallPieces(sentence: string): string[] {
  if (norm(sentence).length <= LONG_SENTENCE) return [sentence];
  const out: string[] = [];
  let cur = "";
  for (const w of sentence.split(/\s+/)) {
    if (cur && norm(`${cur}${w}`).length > PIECE) {
      out.push(cur);
      cur = "";
    }
    cur = cur ? `${cur} ${w}` : w;
    if (/[,，]$/.test(cur) && norm(cur).length >= PIECE / 2) {
      out.push(cur);
      cur = "";
    }
  }
  if (cur && norm(cur).length < 8 && out.length) out[out.length - 1] += ` ${cur}`;
  else if (cur) out.push(cur);
  return out;
}

/**
 * The words surely heard in a scene, whoever reads: the narration of a "narration" scene, or the quote of a
 * real-voice scene. A "music" scene's narration is not read by the narrator. With both a quote and a narration,
 * the narrator's and the first-recording videos play the quote and a customer reading again reads the narration,
 * so neither is sure (oneVoice leaves one of them).
 */
const heardWords = (s: SceneRow) =>
  s.sound === "narration" ? s.narration : s.sound === "original" && !s.narration.trim() ? (s.originalQuote ?? "") : "";

/** whole: which sentence of the story this is (a piece of); start: where it is in the story's letters */
type Sentence = { text: string; key: string; para: number; whole: number; start: number };
type Token = { key: string; a: number; b: number };

function sentencesOf(paragraphs: { text: string }[]): Sentence[] {
  let start = 0, whole = 0;
  return paragraphs.flatMap((p, para) =>
    splitText(p.text).flatMap((t) => {
      const n = whole++;
      return smallPieces(t).map((text) => {
        const key = norm(text);
        start += key.length;
        return { text, key, para, whole: n, start: start - key.length };
      });
    }),
  );
}

/**
 * Where each sentence of the story is heard. The scenes' words are one line of letters (norm: no spacing or
 * punctuation), so a sentence cut over two scenes is found too. Longer sentences are found first; a short one
 * only where it stands by itself, not inside other words. Each place counts for one sentence, so a sentence
 * that is twice in the text must be heard twice. `moved`: heard, but not in the story's order.
 */
function align(paragraphs: { text: string }[], scenes: SceneRow[]) {
  const story = sentencesOf(paragraphs);
  const edges = new Set([0]);
  const starts: number[] = [];
  let heard = "";
  for (const s of scenes) {
    starts.push(heard.length);
    for (const x of splitText(heardWords(s))) {
      heard += norm(x);
      edges.add(heard.length);
    }
  }
  const used = new Uint8Array(heard.length);
  const tokens: Token[] = [];
  for (const key of [...new Set(story.map((x) => x.key))].sort((x, y) => y.length - x.length)) {
    for (let a = heard.indexOf(key); a >= 0; a = heard.indexOf(key, a + 1)) {
      const b = a + key.length;
      if (used.subarray(a, b).some(Boolean) || (key.length < 8 && !(edges.has(a) && edges.has(b)))) continue;
      used.fill(1, a, b);
      edges.add(a).add(b);
      tokens.push({ key, a, b });
    }
  }
  tokens.sort((x, y) => x.a - y.a);
  // the story and what is heard, side by side in order (longest common subsequence) …
  const n = story.length, m = tokens.length;
  const best = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) best[i][j] = story[i].key === tokens[j].key ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  const at: (number | null)[] = story.map(() => null);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (story[i].key === tokens[j].key) at[i++] = j++;
    else if (best[i + 1][j] >= best[i][j + 1]) i++;
    else j++;
  }
  // … then the ones heard at another place
  const taken = new Set(at);
  const moved: number[] = [];
  for (let i = 0; i < n; i++) {
    if (at[i] !== null) continue;
    const j = tokens.findIndex((t, k) => t.key === story[i].key && !taken.has(k));
    if (j < 0) continue;
    at[i] = j;
    taken.add(j);
    moved.push(i);
  }
  return { story, starts, edges, tokens, at, moved, doubled: tokens.filter((_, j) => !taken.has(j)) };
}

/** The customer asked to leave these words out (the same words as the check "뺀 이야기"). */
const leftOut = (words: string[]) => {
  const keys = words.filter((w) => w.length >= 2).map(norm).filter(Boolean);
  return (key: string) => keys.some((k) => key.includes(k));
};

/**
 * Real-voice words that are not in the approved text: compared as narration is ("이야기 글에서만": letters only, sentence
 * by sentence). Such a quote does not play in a 7-step story; its approved sentence is narrated (putBackMissing).
 */
function notInText(s: SceneRow, paragraphs: { text: string }[]) {
  if (s.sound !== "original") return [];
  const story = norm(paragraphs.map((x) => x.text).join("\n"));
  return splitText(s.originalQuote ?? "").filter((x) => !story.includes(norm(x)));
}

/** How much of the approved text is heard, and what is wrong with it (letters as in norm). */
export function heardReport(paragraphs: { text: string }[], scenes: SceneRow[], leaveOutWords: string[]) {
  const { story, starts, edges, tokens, at, moved, doubled } = align(paragraphs, scenes);
  const skip = leftOut(leaveOutWords);
  const silent = story.filter((_, i) => at[i] === null);
  const missing = silent.filter((x) => !skip(x.key));
  const letters = (xs: { key: string }[]) => xs.reduce((n, x) => n + x.key.length, 0);
  const missingLetters = letters(missing);
  const wanted = letters(story) - letters(silent.filter((x) => skip(x.key)));
  // a real voice saying a part of a sentence that is heard as a whole too
  const twice = scenes.flatMap((s, r) => {
    if (s.sound !== "original") return [];
    const said = norm(heardWords(s));
    const cuts = [...edges].filter((e) => e >= starts[r] && e <= starts[r] + said.length).sort((x, y) => x - y);
    return cuts.slice(1).flatMap((b, k) => {
      if (tokens.some((t) => t.a < b && cuts[k] < t.b)) return [];
      const part = said.slice(cuts[k] - starts[r], b - starts[r]);
      return story.find((x, i) => at[i] !== null && x.key.includes(part))?.text ?? [];
    });
  });
  return {
    missing: missing.map((x) => x.text),
    skipped: silent.filter((x) => skip(x.key)).map((x) => x.text),
    moved: moved.map((i) => story[i].text),
    doubled: [...doubled.map((t) => story.find((x) => x.key === t.key)!.text), ...twice],
    missingLetters,
    share: wanted ? 1 - missingLetters / wanted : 1,
  };
}

/** The approved sentences that are heard in no scene, in the story's order (of a very long one, the missing pieces). */
export const missingSentences = (paragraphs: { text: string }[], scenes: SceneRow[], leaveOutWords: string[]): string[] =>
  heardReport(paragraphs, scenes, leaveOutWords).missing;

/** Scenes with more narration than one scene (one talk take) can hold. */
const longScenes = (scenes: SceneRow[]) => scenes.filter((s) => s.sound === "narration" && readingSec(s.narration) > SCENE_LONG_SEC);

type PutBackMaterial = Pick<ScenarioMaterial, "p" | "v" | "maxPictures"> & {
  m: { leaveOut: { words: string[] }[] };
  project: Pick<ScenarioMaterial["project"], "videoKind" | "narrationVoice" | "aiVideoMax">;
};

/** One text to hear per scene, the same for every reader: either the real voice's quote or the narration. */
function oneVoice(s: SceneRow, sm: Pick<PutBackMaterial, "p" | "v" | "project">): SceneRow {
  const story = norm(sm.p.map((x) => x.text).join("\n"));
  const approved = (t: string) => splitText(t).some((x) => story.includes(norm(x)));
  if (s.sound === "music") return approved(s.narration) ? { ...s, sound: "narration" } : s;
  if (s.sound !== "original") return s;
  const quote = s.originalQuote ?? "";
  const recorded = norm(quote) !== "" && norm(sm.v.find((x) => x.id === s.originalTellingId)?.text ?? "").includes(norm(quote));
  // talk: the person speaks only over narration (talkTimeline), so no real-voice scenes there
  if (recorded && sm.project.videoKind !== "talking" && splitText(s.narration).every((x) => norm(quote).includes(norm(x)))) return { ...s, narration: "" };
  return { ...s, sound: "narration", narration: approved(s.narration) ? s.narration : quote || s.narration, originalTellingId: null, originalQuote: null };
}

/** A text cut at these places (counted in norm letters); spacing and punctuation stay with the words before. */
function cutText(text: string, places: number[]) {
  const pos = [...text.split("").keys()].filter((i) => norm(text[i]));
  const raw = (c: number) => {
    const gap = text.slice(pos[c - 1] + 1, pos[c]).search(/\s\S*$/); // an opening quote goes with the next words
    return gap < 0 ? pos[c] : pos[c - 1] + 1 + gap;
  };
  const cuts = [0, ...places.map(raw), text.length];
  return cuts.slice(1).map((end, k) => text.slice(cuts[k], end).trim());
}

type Unit = { text: string; sentence: number; whole: number; para: number };
type Row = { s: SceneRow; units: Unit[]; changed: boolean; emptied: boolean };

/**
 * Words of a scene that are no whole sentence (piece) of the story: the story's own words all the same (a clause
 * beside a leave_out, part of a sentence)? Looked for between the sentences heard before and after, word by word
 * (words may have been left out of it), else in one stretch anywhere. Returns the parts by the story sentence
 * they come from, or null when they are the AI's own words.
 */
function ownWords(text: string, story: Sentence[], lo: number, hi: number): { text: string; i: number }[] | null {
  const letters = story.map((x) => x.key).join("");
  const words = text.split(/\s+/).filter((w) => norm(w));
  const from = story[lo]?.start ?? letters.length;
  const to = story[hi]?.start ?? letters.length;
  const search = (a: number, b: number) => {
    const found: number[] = [];
    for (const w of words) {
      const p = letters.indexOf(norm(w), a);
      if (p < 0 || p + norm(w).length > b) return null;
      found.push(p);
      a = p + norm(w).length;
    }
    return found;
  };
  let places = from < to ? search(from, to) : null;
  if (!places) {
    const p = letters.indexOf(norm(text));
    if (p < 0) return null;
    let a = p;
    places = words.map((w) => (a += norm(w).length) - norm(w).length);
  }
  const out: { text: string; i: number }[] = [];
  words.forEach((w, k) => {
    const i = story.findLastIndex((x) => x.start <= places[k]);
    const last = out[out.length - 1];
    if (last?.i === i) last.text += ` ${w}`;
    else out.push({ text: w, i });
  });
  return out;
}

/** A changed scene's words in scenes within the rules; with fewer pictures left (`most`), in longer ones. */
function pack(units: Unit[], talking: boolean, byPara: boolean, most: number) {
  const fit = (sentences: number, sec: number, paras: boolean) => {
    const out: Unit[][] = [];
    for (const u of units) {
      const cur = out[out.length - 1];
      const all = cur && [...cur, u];
      if (!all || new Set(all.map((x) => x.whole)).size > sentences || readingSec(all.map((x) => x.text).join("")) > sec || (paras && cur[cur.length - 1].para !== u.para)) out.push([u]);
      else cur.push(u);
    }
    return out;
  };
  const max = talking ? 4 : 3;
  let out = fit(max, SCENE_SEC, byPara);
  for (let k = 1; out.length > most && k < 20; k *= 1.1) out = fit(max * k, Math.min(SCENE_SEC * k, SCENE_LONG_SEC), false);
  // still too few pictures: past the long limit, but by as little as possible
  for (let sec = SCENE_LONG_SEC; out.length > most; sec *= 1.1) out = fit(Infinity, sec, false);
  return out;
}
/** The fewest scenes these words need. */
const fewest = (units: Unit[]) => {
  let n = 0, cur = "";
  for (const u of units) {
    if (n && readingSec(cur + u.text) <= SCENE_LONG_SEC) cur += u.text;
    else [n, cur] = [n + 1, u.text];
  }
  return Math.max(1, n);
};

/**
 * After the AI's last try: every approved sentence still missing goes next to its neighbours, word for word.
 * It goes to the scene holding the sentence before it, else the one after it (the one after it first when only
 * that one is of the same paragraph: recordings are read by paragraph, lib/scriptRead.ts). Narration goes away only
 * when it is not in the approved text (the AI's own wording of the missing one) or is part of a sentence put back,
 * so nothing is heard twice; a scene emptied like this takes the missing sentence itself. A real voice whose words
 * are not in the approved text (notInText), or are only part of a sentence put back, does not play: the approved
 * sentence is narrated in its scene, or the scene goes away when that is narrated already. Then a changed or
 * over-long scene is split: the new scene shows the same thing in its own picture, as long as the story's picture
 * count allows.
 * Nothing missing, no such quote and no over-long scene: the scenes as they are.
 */
export function putBackMissing(scenes: SceneRow[], sm: PutBackMaterial): SceneRow[] {
  const other = new Set<SceneRow>(); // a real voice that does not play: an empty scene, for the approved sentence of its place
  const given = scenes.map((x) => {
    const s = oneVoice(x, sm);
    if (!notInText(s, sm.p).length) return s;
    const silent: SceneRow = { ...s, sound: s.method === "title_card" ? "music" : "narration", narration: "", originalTellingId: null, originalQuote: null };
    if (s.method !== "title_card") other.add(silent);
    return silent;
  });
  const { story, starts, edges, tokens, at } = align(sm.p, given);
  const skip = leftOut(sm.m.leaveOut.flatMap((x) => x.words));
  const gone = new Set(story.flatMap((x, i) => (at[i] === null && !skip(x.key) ? [i] : [])));
  const tooLong = new Set(longScenes(given));
  if (!given.length || (!gone.size && !tooLong.size && !other.size)) return given;

  const sentenceOf = new Map(at.flatMap((j, i) => (j === null ? [] : [[j, i] as const])));
  const unitOf = (text: string, i: number): Unit => ({ text, sentence: i, whole: story[i].whole, para: story[i].para });
  const rows: Row[] = given.map((s, r) => {
    const text = heardWords(s);
    const from = starts[r], to = from + norm(text).length;
    if (from === to) return { s, units: [], changed: false, emptied: other.has(s) };
    const places = [...edges].filter((e) => e > from && e < to).sort((x, y) => x - y);
    const parts = cutText(text, places.map((e) => e - from));
    let dropped = false;
    const units = parts.flatMap((part, k): Unit[] => {
      const a = k ? places[k - 1] : from;
      const t = tokens.findIndex((x) => x.a <= a && a < x.b);
      const i = sentenceOf.get(t);
      if (i !== undefined) return [unitOf(part, i)];
      // not a whole sentence: the sentences heard before and after it show where to look in the story
      const near = (f: (x: Token) => boolean) => tokens.flatMap((x, j) => (f(x) && sentenceOf.has(j) ? [sentenceOf.get(j)!] : []));
      const lo = (near((x) => x.b <= a).pop() ?? -1) + 1;
      const hi = near((x) => x.a >= a + norm(part).length)[0] ?? story.length;
      const own = ownWords(part, story, lo, hi);
      const keep = (own ?? []).filter((x) => !gone.has(x.i));
      if (!own || keep.length < own.length) dropped = true;
      // a place in the story only for words of a sentence heard nowhere else
      return keep.flatMap((x) => smallPieces(x.text).map((piece) => ({ ...unitOf(piece, x.i), sentence: at[x.i] === null ? x.i : -1 })));
    });
    if (s.sound === "original") {
      // only part of a sentence that is put back whole: narration too
      if (!dropped) return { s, units, changed: false, emptied: false };
      s = { ...s, sound: "narration", originalTellingId: null, originalQuote: null };
    }
    // a title read aloud that is not in the story: the card stays, silent
    if (dropped && !units.length && s.method === "title_card") return { s: { ...s, sound: "music", narration: "" }, units, changed: false, emptied: false };
    return { s, units, changed: dropped || tooLong.has(s), emptied: dropped && !units.length };
  });

  const find = (i: number, last: boolean) => {
    const all = rows.flatMap((r, k) => r.units.flatMap((u, n) => (i >= 0 && u.sentence === i ? [{ r, k, n }] : [])));
    return last ? all[all.length - 1] : all[0];
  };
  const spoken = (r: Row) => r.s.sound === "narration";
  for (const i of gone) {
    const unit = unitOf(story[i].text, i);
    let b = i - 1, n = i + 1;
    while (b >= 0 && !find(b, true)) b--; // a sentence left out on purpose is in no scene
    while (n < story.length && !find(n, false)) n++;
    const before = find(b, true), after = find(n, false);
    const put = (r: Row, index: number) => {
      if (!spoken(r)) r.s = { ...r.s, sound: "narration", originalTellingId: null, originalQuote: null };
      r.units.splice(index, 0, unit);
      r.changed = true;
      r.emptied = false;
    };
    // a scene whose own words went away, between the neighbour before and the next words
    const from = (before?.k ?? -1) + 1;
    const next = rows.findIndex((r, k) => k >= from && r.units.length > 0);
    const midScene = before && before.n < before.r.units.length - 1;
    const empty = midScene ? undefined : rows.slice(from, next < 0 ? rows.length : next).find((r) => r.emptied);
    const samePara = before && after && story[b].para !== unit.para && story[n].para === unit.para && after.n === 0;
    if (empty) put(empty, 0);
    else if (after && spoken(after.r) && (!before || samePara || !spoken(before.r))) put(after.r, after.n);
    else if (before) put(before.r, before.n + 1);
    else if (after) put(after.r, after.n);
    else put(rows.find((r) => r.s.method !== "title_card") ?? rows[0], 0); // no words anywhere
  }

  const talking = sm.project.videoKind === "talking";
  const kept = rows.filter((r) => !r.emptied);
  const count = (f: (s: SceneRow) => boolean) => kept.filter((r) => f(r.s)).length;
  // as makeV4 counts them: a moving scene past its own limit takes a picture
  const videos = count((s) => s.method === "ai_video");
  const pictures = count((s) => s.method !== "title_card" && s.method !== "ai_video") + (talking ? videos : Math.max(0, videos - sm.project.aiVideoMax));
  let left = sm.maxPictures === null ? Infinity : Math.max(0, sm.maxPictures - pictures);
  const picture = (r: Row) => r.s.method !== "title_card" && (talking || r.s.method !== "ai_video");
  const extra = (r: Row) => (r.changed && r.s.method !== "title_card" ? fewest(r.units) - 1 : 0);
  const extras = (from: number) => kept.slice(from).reduce((n, r) => n + extra(r), 0);
  // no picture for a scene that must be split: two short neighbours share one
  while (extras(0) > left) {
    const words = (k: number) => norm([...kept[k].units, ...kept[k + 1].units].map((u) => u.text).join("")).length;
    const pair = kept
      .map((_, k) => k)
      .filter((k) => k + 1 < kept.length && [kept[k], kept[k + 1]].every((r) => spoken(r) && picture(r)) && fewest([...kept[k].units, ...kept[k + 1].units]) === 1)
      .sort((x, y) => words(x) - words(y))[0];
    if (pair === undefined) break;
    const [a, b] = [kept[pair], kept[pair + 1]];
    kept.splice(pair, 2, { s: { ...a.s, paragraphIds: [...new Set([...a.s.paragraphIds, ...b.s.paragraphIds])] }, units: [...a.units, ...b.units], changed: true, emptied: false });
    left++;
  }
  return kept.flatMap((r, at) => {
    if (!r.changed) return [r.s];
    const title = r.s.method === "title_card";
    const most = title ? Infinity : 1 + Math.max(0, left - extras(at + 1));
    const parts = pack(r.units, talking, customerVoice(sm.project.narrationVoice), most);
    if (!title) left -= parts.length - 1;
    return parts.map((units, k): SceneRow => {
      const narration = units.map((u) => u.text).join(" ");
      const paras = units.map((u) => sm.p[u.para].id);
      return {
        ...r.s,
        narration,
        paragraphIds: [...new Set(parts.length > 1 ? paras : [...r.s.paragraphIds, ...paras])],
        method: k > 0 && r.s.method === "ai_video" ? "ai_image" : r.s.method,
        durationSec: Math.max(estimateSec(narration), 3),
      };
    });
  });
}

const quoted = (xs: string[]) => xs.slice(0, 20).map((x) => `“${x.slice(0, 60)}”`).join(", ");
const MISSING = "빠진 문장";
const LONG = "장면 길이";
const QUOTE = "목소리와 글";

/** 7-step stories only. The details are also the reasons the AI is given for its next try. */
function wholeTextChecks(heard: ReturnType<typeof heardReport>, scenes: SceneRow[], paragraphs: { text: string }[]): CheckResult[] {
  const { missing, skipped, moved, doubled } = heard;
  const long = longScenes(scenes);
  const other = scenes.flatMap((s) => notInText(s, paragraphs));
  const left = skipped.length ? ` (빼 달라고 한 내용이 있어 넣지 않은 문장 ${skipped.length}개: ${quoted(skipped)})` : "";
  const order = [moved.length ? `글의 차례와 다른 곳에 있음: ${quoted(moved)}` : "", doubled.length ? `글보다 여러 번 들림: ${quoted(doubled)}` : ""].filter(Boolean);
  return [
    { name: MISSING, ok: missing.length === 0, detail: (missing.length ? `확정 글에서 빠진 문장 ${missing.length}개: ${quoted(missing)}` : skipped.length ? "나머지 문장이 모두 들어감" : "확정 글의 모든 문장이 들어감") + left },
    { name: LONG, ok: long.length === 0, detail: long.length ? `한 장면이 ${SCENE_LONG_SEC}초를 넘음 (장면 ${long.map((s) => scenes.indexOf(s) + 1).join(", ")}): 장면을 나눔` : `모든 장면이 ${SCENE_LONG_SEC}초 안` },
    { name: QUOTE, ok: other.length === 0, detail: other.length ? `확정 글에 없는 말을 실제 목소리로 씀: ${quoted(other)}. 글의 문장과 똑같은 말만 실제 목소리로, 아니면 글의 문장을 narration으로` : "실제 목소리가 모두 확정 글의 말" },
    { name: "문장 차례", ok: order.length === 0, detail: order.join(" / ") || "글의 차례대로 한 번씩" },
  ];
}

/** Automatic checks (code only) — the same idea as the draft checks. */
export function runScenarioChecks(
  scenes: SceneRow[],
  sm: Pick<ScenarioMaterial, "p" | "v"> & { m: Pick<Material, "s" | "leaveOut">; project: { steps7: boolean } },
  targetSec: number,
  extraSources: string[] = [],
): CheckResult[] {
  const story = norm(sm.p.map((x) => x.text).join("\n") + "\n" + extraSources.join("\n"));
  const sentences = (t: string) => t.split(/(?<=[.!?。])\s+|\n+/).map((x) => x.trim()).filter((x) => norm(x).length >= 4);
  const notInStory = scenes.flatMap((s) => sentences(s.narration).filter((x) => !story.includes(norm(x))));
  const badOriginal = scenes.filter((s) => {
    if (s.sound !== "original") return false;
    const v = sm.v.find((x) => x.id === s.originalTellingId);
    return !v || !s.originalQuote || !norm(v.text).includes(norm(s.originalQuote));
  });
  const usable = new Set(sm.m.s.filter((x) => x.ok).map((x) => x.id));
  const badPhotos = scenes.flatMap((s) => s.showingIds.filter((id) => !usable.has(id)));
  const banned = sm.m.leaveOut.flatMap((x) => x.words).filter((w) => w.length >= 2);
  const usedBanned = banned.filter((w) => scenes.some((s) => norm(`${s.narration}${s.visual}${s.originalQuote ?? ""}`).includes(norm(w))));
  const noSource = scenes.filter((s) => s.paragraphIds.length === 0);
  const total = scenes.reduce((n, s) => n + s.durationSec, 0);
  // 7-step stories: the length is the whole text's, with room in every scene for its 2 seconds and the rounding up
  const steps7 = sm.project.steps7;
  const base = steps7 ? fullTextSec(sm.p) : targetSec;
  const room = OVER_TARGET_SEC + (steps7 ? scenes.length * 3 : 0);
  const heard = steps7 ? heardReport(sm.p, scenes, sm.m.leaveOut.flatMap((x) => x.words)) : null;
  return [
    { name: "이야기 글에서만", ok: notInStory.length === 0, detail: notInStory.length ? `확정 글에 없는 문장: “${notInStory[0].slice(0, 40)}”` : "모든 내레이션이 확정 글의 문장" },
    { name: "실제 목소리", ok: badOriginal.length === 0, detail: badOriginal.length ? `녹음에 없는 말을 실제 목소리로 씀 (장면 ${scenes.indexOf(badOriginal[0]) + 1})` : `${scenes.filter((s) => s.sound === "original").length}곳, 녹음과 일치` },
    { name: "사진 사용 범위", ok: badPhotos.length === 0, detail: badPhotos.length ? `쓰면 안 되는 사진 ${badPhotos.length}장` : "범위 안" },
    { name: "뺀 이야기", ok: usedBanned.length === 0, detail: usedBanned.length ? `빼 달라고 한 내용: “${usedBanned[0]}”` : "들어가지 않음" },
    { name: "근거 문단", ok: noSource.length === 0, detail: noSource.length ? `근거 없는 장면 ${noSource.length}개` : "모든 장면에 근거" },
    { name: "길이", ok: total > 0 && total <= base + room, detail: `${total}초 (기준 ${base}초${total < base / 2 ? ", 이야기가 짧아 짧은 영상" : ""})` },
    ...(heard ? wholeTextChecks(heard, scenes, sm.p) : []),
  ];
}

/** What the writer is given. */
export function writerContent(
  sm: Pick<ScenarioMaterial, "p" | "v" | "maxPictures"> & { m: Pick<Material, "s" | "leaveOut" | "unresolved">; project: { steps7: boolean; targetSec: number } },
  title: string,
  retry: string[],
  timNote?: string,
) {
  const { m, p, v, project } = sm;
  return [
    `<title>${title}</title>`,
    `<target_seconds>${project.steps7 ? fullTextSec(p) : project.targetSec}</target_seconds>`,
    project.steps7 && sm.maxPictures !== null ? `<max_pictures>${sm.maxPictures}</max_pictures>` : "",
    `<story>\n${p.map((x) => `[${x.ref}]${x.heading ? ` (${x.heading})` : ""} ${x.text}`).join("\n\n")}\n</story>`,
    v.length ? `<voice_recordings>\n${v.map((x) => `[${x.ref}] ${x.text}`).join("\n\n")}\n</voice_recordings>` : "",
    m.s.length ? `<photos>\n${m.s.map((x) => `[${x.ref}] ${x.text}`).join("\n")}\n</photos>` : "",
    m.leaveOut.length ? `<leave_out>\n${m.leaveOut.map((x) => `- ${x.note}`).join("\n")}\n</leave_out>` : "",
    m.unresolved.length ? `<unresolved>\n${m.unresolved.map((x) => `- ${x}`).join("\n")}\n</unresolved>` : "",
    timNote ? `<tim_note>\n${timNote}\n</tim_note>` : "",
    retry.length
      ? `<previous_attempt_failed>\n지난 시나리오가 자동 검사를 통과하지 못했습니다. 아래를 고쳐서 다시 만들어 주세요.\n${retry.map((r) => `- ${r}`).join("\n")}\n</previous_attempt_failed>`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

async function callWriter(projectId: string, sm: ScenarioMaterial, key: string, retry: string[], timNote?: string) {
  const { project } = sm;
  const content = writerContent(sm, sm.m.plan.chosenTitle ?? sm.draft.title, retry, timNote);
  try {
    const res = await new Anthropic().beta.messages
      .stream({
        model: claudeModel(),
        max_tokens: project.steps7 ? 64000 : 32000, // the whole text of a 15-minute reading, and the thinking
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "high", format: betaZodOutputFormat(ScenarioSchema) },
        system: systemFor(project),
        messages: [{ role: "user", content }],
      })
      .finalMessage();
    const out = res.parsed_output;
    const ok = res.stop_reason !== "refusal" && Boolean(out?.scenes.length);
    await db.job.create({
      data: {
        projectId,
        type: "scenario",
        key,
        status: ok ? "done" : "fallback",
        model: res.model,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
        error: ok ? null : `stop_reason=${res.stop_reason}`,
      },
    });
    return ok ? out : null;
  } catch (error) {
    await db.job.create({
      data: { projectId, type: "scenario", key, status: "failed", model: claudeModel(), error: describeError(error) },
    });
    return null;
  }
}

function toScenes(out: ScenarioOut, sm: ScenarioMaterial): SceneRow[] {
  const v4 = sm.project.making === "v4";
  const para = new Map(sm.p.map((x) => [x.ref, x.id]));
  const voice = new Map(sm.v.map((x) => [x.ref, x.id]));
  const pic = new Map(sm.m.s.map((x) => [x.ref, x.id]));
  const rows = out.scenes.map((s): SceneRow => {
    const narration = s.narration.trim();
    const original = s.sound === "original" && s.originalRef ? (voice.get(s.originalRef) ?? null) : null;
    const showingIds = s.showingRefs.map((r) => pic.get(r)).filter(Boolean) as string[];
    const quoteSec = original && s.originalQuote ? estimateSec(s.originalQuote) : 0;
    return {
      paragraphIds: s.paragraphRefs.map((r) => para.get(r)).filter(Boolean) as string[],
      narration,
      sound: original ? "original" : s.sound === "original" ? "narration" : s.sound,
      originalTellingId: original,
      originalQuote: original ? (s.originalQuote?.trim() ?? null) : null,
      visual: s.visual.trim(),
      // v4: no customer media or shooting — everything is a picture
      method: v4 && (s.method === "customer_media" || s.method === "shoot") ? "ai_image" : s.method === "customer_media" && !showingIds.length ? "shoot" : s.method,
      showingIds: v4 ? [] : showingIds,
      face: s.method === "title_card" ? "none" : s.face,
      // Never shorter than the words need.
      durationSec: Math.max(Math.round(s.durationSec) || 0, estimateSec(narration), quoteSec, 3),
    };
  });
  return sm.project.steps7 ? rows.map((s) => oneVoice(s, sm)) : rows;
}

async function routeScenario(projectId: string, scenarioId: string, checksOk: boolean) {
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  // Tim 2026-12-06: 7-step stories — once the customer has decided everything and paid, the scenes are made
  // and shown without Tim's approval. gateScenario is not read here: it is true by default on every story,
  // so reading it kept every 7-step story waiting for Tim (C75, 2026-12-07).
  if (project.making === "v4" && project.steps7) {
    await autoApproveScenario(projectId, scenarioId, checksOk);
    return;
  }
  // v4 (older stories): Tim checks first (T1) — the customer does not see the scenes (DEC-035)
  const toTim = project.gateScenario || !checksOk || project.making === "v4";
  await db.$transaction([
    db.scenario.updateMany({
      where: { projectId, id: { not: scenarioId }, status: { in: ["tim_review", "customer_review"] } },
      data: { status: "superseded" },
    }),
    db.scenario.update({ where: { id: scenarioId }, data: { status: toTim ? "tim_review" : "customer_review" } }),
    db.project.update({
      where: { id: projectId },
      data: { stage: 6, status: toTim ? "scenario_tim_review" : "scenario_customer_review" },
    }),
    db.event.create({ data: { projectId, type: "scenario_ready", detail: { scenarioId, checksOk, to: toTim ? "tim" : "customer" } } }),
  ]);
}

/**
 * 7-step stories: approve the scenario without Tim and start the pictures. A scenario that failed a check was
 * already rewritten by the AI with the reasons (generateScenario, up to MAX_RETRIES); it goes on too. Only
 * content that may not be drawn (illegal, sexual, cruel, hateful …: lib/safety.ts) is refused — then Tim has to
 * talk to the customer.
 */
export async function autoApproveScenario(projectId: string, scenarioId: string, checksOk: boolean) {
  const sc = await db.scenario.findUniqueOrThrow({ where: { id: scenarioId }, include: { scenes: { orderBy: { order: "asc" } } } });
  const { pictureOk } = await import("./safety");
  const safe = await pictureOk(projectId, sc.scenes.map((x, i) => `[${i + 1}] 보일 것: ${x.visual}\n들릴 말: ${x.narration}`).join("\n\n"), "scenario");
  if (!safe.ok) {
    await stillMine(projectId, scenarioId, async (tx) => {
      await tx.scenario.update({ where: { id: scenarioId }, data: { status: "failed", checks: [...((sc.checks as object[] | null) ?? []), { name: "그림 내용", ok: false, detail: safe.reason }] } });
      await tx.project.update({ where: { id: projectId }, data: { stage: 6, status: "scenario_failed" } });
      await tx.event.create({ data: { projectId, type: "content_refused", detail: { scenarioId, reason: safe.reason } } });
    });
    return;
  }
  if (!(await approveAuto(projectId, scenarioId, checksOk))) return;
  const { prepareV4 } = await import("./makeV4");
  await prepareV4(projectId);
}

/** The approval itself: false (nothing written) when the story was canceled or erased, or its scenes started again, meanwhile. */
export const approveAuto = (projectId: string, scenarioId: string, checksOk: boolean) =>
  stillMine(projectId, scenarioId, async (tx) => {
    await tx.scenario.updateMany({
      where: { projectId, id: { not: scenarioId }, status: { in: ["tim_review", "customer_review"] } },
      data: { status: "superseded" },
    });
    await tx.scenario.update({ where: { id: scenarioId }, data: { status: "approved", approvedAt: new Date() } });
    await tx.project.update({ where: { id: projectId }, data: { stage: 7, status: "scene_preparing" } });
    await tx.event.create({ data: { projectId, type: "scenario_approved_auto", detail: { scenarioId, checksOk } } });
  });

const sceneData = (s: SceneRow, order: number, changed = false) => ({
  order,
  durationSec: s.durationSec,
  narration: s.narration,
  sound: s.sound,
  originalTellingId: s.originalTellingId,
  originalQuote: s.originalQuote,
  visual: s.visual,
  method: s.method,
  showingIds: s.showingIds,
  paragraphIds: s.paragraphIds,
  face: s.face,
  changed,
});

/** 7-step stories run inside a Vercel function of 300 seconds: no new try after this long. */
const NEW_TRY_MS = 150_000;
/** Only sentences missing, and no more than a tenth of the text: code puts them back, no other AI call. */
const ENOUGH_HEARD = 0.9;

/** Replaced in tests only: the AI call, the clock, and what comes after the scenes are saved. */
type Deps = {
  write: (sm: ScenarioMaterial, key: string, reasons: string[]) => Promise<ScenarioOut | null>;
  now: () => number;
  route: typeof routeScenario;
};

/** Make a new scenario version. Runs in the background. Never throws. */
export async function generateScenario(projectId: string, opts: { timNote?: string } & Partial<Deps> = {}) {
  const now = opts.now ?? Date.now;
  const started = now();
  const last = await db.scenario.findFirst({ where: { projectId }, orderBy: { version: "desc" } });
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const approvedDraft = await db.draft.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" } });
  const create = (tx: Tx) => tx.scenario.create({
    data: {
      projectId,
      version: (last?.version ?? 0) + 1,
      status: "generating",
      draftId: approvedDraft?.id ?? "",
      targetSec: project.targetSec,
      createdBy: "ai",
      checks: [],
      timNote: opts.timNote,
    },
  });
  const going = { stage: 6, status: "scenario_generating" };
  let scenario: Awaited<ReturnType<typeof create>>;
  if (project.steps7) {
    // canceled or erased meanwhile: left as it is
    const run = await db.$transaction(async (tx) => ((await tx.project.updateMany({ where: { id: projectId, ...OPEN }, data: going })).count ? create(tx) : null));
    if (!run) return;
    scenario = run;
  } else {
    scenario = await create(db);
    await db.project.update({ where: { id: projectId }, data: going });
  }
  try {
    if (!opts.write && !hasClaudeCredentials()) throw new Error("Claude 키가 없어 시나리오를 만들 수 없습니다.");
    const sm = await material(projectId);
    const write = opts.write ?? ((m, key, why) => callWriter(projectId, m, key, why, opts.timNote));
    let scenes: SceneRow[] = [];
    let checks: CheckResult[] = [];
    let reasons: string[] = [];
    let attempts = 0;
    let best: { scenes: SceneRow[]; checks: CheckResult[]; lost: number; failed: number } | null = null; // 7-step stories: the fewest letters missing
    for (; attempts <= MAX_RETRIES; attempts++) {
      if (project.steps7 && attempts > 0 && now() - started >= NEW_TRY_MS) break;
      const out = await write(sm, `scenario:${scenario.id}:${attempts}`, reasons);
      if (!out) continue;
      scenes = toScenes(out, sm);
      checks = runScenarioChecks(scenes, sm, project.targetSec);
      const failed = checks.filter((c) => !c.ok);
      reasons = failed.map((c) => `${c.name}: ${c.detail}`);
      if (project.steps7) {
        const { missingLetters: lost, share } = heardReport(sm.p, scenes, sm.m.leaveOut.flatMap((x) => x.words));
        if (!best || lost < best.lost || (lost === best.lost && failed.length < best.failed)) best = { scenes, checks, lost, failed: failed.length };
        if (failed.length === 1 && failed[0].name === MISSING && share >= ENOUGH_HEARD) break;
      }
      if (!reasons.length) break;
    }
    if (best) ({ scenes, checks } = best);
    if (!scenes.length) throw new Error("시나리오를 만들지 못했습니다.");
    // 7-step stories go on without Tim: what the AI still left out is put back by code, over-long scenes
    // are split, and a real voice saying something else than the text gives way to the text
    if (project.steps7 && checks.some((c) => [MISSING, LONG, QUOTE].includes(c.name) && !c.ok)) {
      scenes = putBackMissing(scenes, sm);
      checks = runScenarioChecks(scenes, sm, project.targetSec);
    }
    const data = {
      attempts: Math.min(attempts + 1, MAX_RETRIES + 1),
      checks,
      scenes: { create: scenes.map((s, i) => sceneData(s, i)) },
    };
    if (project.steps7) {
      if (!(await stillMine(projectId, scenario.id, (tx) => tx.scenario.update({ where: { id: scenario.id }, data })))) return;
    } else await db.scenario.update({ where: { id: scenario.id }, data });
    await (opts.route ?? routeScenario)(projectId, scenario.id, checks.every((c) => c.ok));
  } catch (error) {
    const fail = async (tx: Tx) => {
      await tx.scenario.update({
        where: { id: scenario.id },
        data: { status: "failed", checks: [{ name: "작성", ok: false, detail: describeError(error) }] },
      });
      await tx.project.update({ where: { id: projectId }, data: { stage: 6, status: "scenario_failed" } });
      await tx.event.create({ data: { projectId, type: "scenario_failed", detail: { error: describeError(error) } } });
    };
    // also when the pictures could not be prepared after the automatic approval: Tim is told (timAlert 6b)
    if (project.steps7) await stillMine(projectId, scenario.id, fail, true);
    else await fail(db);
  }
}

type Tx = Pick<typeof db, "scenario" | "project" | "event">;
/** A story the customer has neither canceled nor erased. */
const OPEN = { canceledAt: null, erasedAt: null };
/** Where a story can be once its scenes are approved, until its pictures are asked for (makeV4 prepareV4). */
const PREPARING = ["scene_preparing", "reading", "voice_cutting", "collecting_assets"];

/**
 * 7-step stories: write a run's result only while this run is the story's current one. A run started again by the
 * Mac worker (claimScenario) marks the older one "superseded"; the late one then writes nothing. The project row is
 * locked first, as in claimScenario, and its updatedAt moves on, so a run that has just saved is not started again.
 * A canceled or erased story is not written to. `approvedToo`: also after this run's scenes were approved.
 */
async function stillMine(projectId: string, scenarioId: string, write: (tx: Tx) => Promise<unknown>, approvedToo = false) {
  return db.$transaction(async (tx) => {
    const open = await tx.project.updateMany({ where: { id: projectId, ...OPEN, status: { in: ["scenario_generating", ...(approvedToo ? PREPARING : [])] } }, data: { stage: 6 } });
    if (!open.count || !(await tx.scenario.count({ where: { id: scenarioId, status: { in: ["generating", ...(approvedToo ? ["approved"] : [])] } } }))) return false;
    await write(tx);
    return true;
  }, { timeout: 30_000 });
}

/** A 7-step story waiting this long for its scenes: the run on the site was cut off (a time limit). */
export const SCENARIO_STALE_MS = 20 * 60 * 1000;
export const SCENARIO_RESTARTS = 2;
const staleWhere = (now: number) => ({ making: "v4", steps7: true, status: "scenario_generating", ...OPEN, updatedAt: { lt: new Date(now - SCENARIO_STALE_MS) } });

/** Mac worker: the stories whose scene making was cut off. */
export const staleScenarios = (now = Date.now()) => db.project.findMany({ where: staleWhere(now), select: { id: true, code: true } });

/**
 * Mac worker: take a cut-off story to start its scenes again. One claim only, however many ask at once: taking it
 * moves updatedAt on. The run before loses its right to write (stillMine). After SCENARIO_RESTARTS the story stops as
 * "scenario_failed" and Tim is told (timAlert). Started: Tim's note of the run that was cut off, for the new one.
 */
export async function claimScenario(projectId: string, now = Date.now()): Promise<{ timNote?: string } | "stopped" | null> {
  return db.$transaction(async (tx) => {
    const n = await tx.project.updateMany({ where: { ...staleWhere(now), id: projectId }, data: { stage: 6 } });
    if (!n.count) return null;
    const cut = await tx.scenario.findFirst({ where: { projectId, status: "generating" }, orderBy: { version: "desc" }, select: { timNote: true } });
    await tx.scenario.updateMany({ where: { projectId, status: "generating" }, data: { status: "superseded" } });
    const before = await tx.event.count({ where: { projectId, type: "scenario_restarted" } });
    if (before >= SCENARIO_RESTARTS) {
      await tx.project.update({ where: { id: projectId }, data: { status: "scenario_failed" } });
      await tx.event.create({ data: { projectId, type: "scenario_failed", detail: { error: `cut off again after ${before} restarts` } } });
      return "stopped";
    }
    await tx.event.create({ data: { projectId, type: "scenario_restarted", detail: { no: before + 1 } } });
    return { timNote: cut?.timNote ?? undefined };
  });
}

export async function currentScenario(projectId: string) {
  return db.scenario.findFirst({
    where: { projectId, status: { notIn: ["superseded", "failed"] } },
    orderBy: { version: "desc" },
    include: { scenes: { orderBy: { order: "asc" } }, comments: { orderBy: { createdAt: "asc" } } },
  });
}

const rowOf = (s: {
  paragraphIds: unknown;
  narration: string;
  sound: string;
  originalTellingId: string | null;
  originalQuote: string | null;
  visual: string;
  method: string;
  showingIds: unknown;
  durationSec: number;
  face?: string | null;
}): SceneRow => ({
  paragraphIds: (s.paragraphIds as string[]) ?? [],
  narration: s.narration,
  sound: s.sound,
  originalTellingId: s.originalTellingId,
  originalQuote: s.originalQuote,
  visual: s.visual,
  method: s.method as Method,
  showingIds: (s.showingIds as string[]) ?? [],
  durationSec: s.durationSec,
  face: s.face ?? "none",
});

/** Run the checks again (after Tim edits a scene). */
export async function recheckScenario(projectId: string, scenarioId: string) {
  const sm = await material(projectId);
  const sc = await db.scenario.findUniqueOrThrow({
    where: { id: scenarioId },
    include: { scenes: { orderBy: { order: "asc" } }, comments: true },
  });
  const checks = runScenarioChecks(sc.scenes.map(rowOf), sm, sc.targetSec, sc.comments.map((c) => c.text));
  await db.scenario.update({ where: { id: scenarioId }, data: { checks } });
  return checks;
}

// ---------------------------------------------------------------------------
// Customer comments on scenes: wording fixes rewrite only that scene (from the
// confirmed text); new stories or a change of direction go to Tim.
// ---------------------------------------------------------------------------

const ReviseSchema = z.object({
  items: z.array(
    z.object({
      commentRef: z.string(),
      kind: z.enum(["wording", "new_story", "direction"]),
      sceneRef: z.string().nullable(),
      narration: z.string().nullable(),
      visual: z.string().nullable(),
    }),
  ),
});

const REVISE_SYSTEM = `당신은 SayAndKeep의 영상 구성 작가입니다. 고객이 시나리오의 장면을 보고 남긴 의견을 하나씩 분류하고, 그 장면 안에서 고칠 수 있으면 그 장면만 고칩니다.

kind
- wording: 그 장면의 들릴 말이나 보일 것을 바꾸는 것 (문장을 빼거나 바꾸기, 화면 설명 고치기, 확정 글의 다른 문장 쓰기)
- new_story: 확정 글에 없는 새 이야기를 넣고 싶다는 것
- direction: 영상 전체의 구성, 길이, 분위기를 바꾸고 싶다는 것

wording일 때 sceneRef(SC1 …)와 고친 narration, visual을 줍니다. narration은 확정 이야기 글(story)의 문장을 그대로 쓰거나 비웁니다 — 새 문장을 쓰지 않습니다. 고객이 의견에서 새로 알려 준 사실은 visual에만 반영할 수 있습니다. AI로 그릴 장면에는 실제 사람의 얼굴을 알아볼 수 있게 그리는 내용을 넣지 않습니다.
new_story, direction일 때 narration, visual은 null.`;

export async function reviseScenario(projectId: string, scenarioId: string) {
  const sc = await db.scenario.findUniqueOrThrow({
    where: { id: scenarioId },
    include: { scenes: { orderBy: { order: "asc" } }, comments: { where: { status: "new" } } },
  });
  const comments = sc.comments;
  const toTim = async (ids: string[]) => {
    if (ids.length) await db.scenarioComment.updateMany({ where: { id: { in: ids } }, data: { status: "to_tim" } });
  };
  try {
    if (!hasClaudeCredentials()) throw new Error("no credentials");
    const sm = await material(projectId);
    const sRefs = sc.scenes.map((s, i) => ({ ref: `SC${i + 1}`, s }));
    const cRefs = comments.map((c, i) => ({ ref: `C${i + 1}`, c }));
    const content = [
      `<story>\n${sm.p.map((x) => `[${x.ref}] ${x.text}`).join("\n\n")}\n</story>`,
      `<scenes>\n${sRefs.map(({ ref, s }) => `[${ref}] 들릴 말: ${s.narration || "(없음)"} / 보일 것: ${s.visual} / 방법: ${s.method}`).join("\n")}\n</scenes>`,
      `<comments>\n${cRefs
        .map(({ ref, c }) => `[${ref}] ${c.sceneId ? `장면 ${sRefs.find((x) => x.s.id === c.sceneId)?.ref ?? "?"}에 대해: ` : "전체에 대해: "}${c.text}`)
        .join("\n")}\n</comments>`,
    ].join("\n\n");
    const res = await new Anthropic().beta.messages.parse({
      model: claudeModel(),
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(ReviseSchema) },
      system: REVISE_SYSTEM,
      messages: [{ role: "user", content }],
    });
    await db.job.create({
      data: {
        projectId,
        type: "scenario_revise",
        key: `scenario_revise:${scenarioId}:${Date.now()}`,
        status: res.parsed_output ? "done" : "fallback",
        model: res.model,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
      },
    });
    const cMap = new Map(cRefs.map((x) => [x.ref, x.c]));
    const sMap = new Map(sRefs.map((x) => [x.ref, x.s]));
    const edits = new Map<string, { narration: string; visual: string }>();
    const applied: string[] = [];
    const tim: string[] = [];
    for (const it of res.parsed_output?.items ?? []) {
      const c = cMap.get(it.commentRef);
      if (!c) continue;
      await db.scenarioComment.update({ where: { id: c.id }, data: { kind: it.kind } });
      const s = it.sceneRef ? sMap.get(it.sceneRef) : undefined;
      if (it.kind === "wording" && s && (it.narration !== null || it.visual)) {
        edits.set(s.id, { narration: (it.narration ?? s.narration).trim(), visual: (it.visual ?? s.visual).trim() || s.visual });
        applied.push(c.id);
      } else tim.push(c.id);
    }
    for (const c of comments) if (!applied.includes(c.id) && !tim.includes(c.id)) tim.push(c.id);

    if (edits.size) {
      const rows = sc.scenes.map((s) => {
        const e = edits.get(s.id);
        const r = rowOf(s);
        return e ? { ...r, narration: e.narration, visual: e.visual, durationSec: Math.max(estimateSec(e.narration), r.sound === "narration" ? 3 : r.durationSec) } : r;
      });
      const checks = runScenarioChecks(rows, sm, sc.targetSec, comments.map((c) => c.text));
      const next = await db.scenario.create({
        data: {
          projectId,
          version: (await db.scenario.count({ where: { projectId } })) + 1,
          status: "generating",
          draftId: sc.draftId,
          targetSec: sc.targetSec,
          createdBy: "ai",
          attempts: 1,
          checks,
          scenes: { create: rows.map((r, i) => sceneData(r, i, edits.has(sc.scenes[i].id))) },
        },
      });
      await db.scenarioComment.updateMany({ where: { id: { in: applied } }, data: { status: "applied" } });
      await db.scenario.update({ where: { id: scenarioId }, data: { status: "superseded" } });
      await toTim(tim);
      if (tim.length) {
        await db.scenario.update({ where: { id: next.id }, data: { status: "tim_review" } });
        await db.project.update({ where: { id: projectId }, data: { stage: 6, status: "scenario_revision_tim" } });
      } else {
        await routeScenario(projectId, next.id, checks.every((c) => c.ok));
      }
    } else {
      await toTim(tim);
      await db.scenario.update({ where: { id: scenarioId }, data: { status: "tim_review" } });
      await db.project.update({ where: { id: projectId }, data: { stage: 6, status: "scenario_revision_tim" } });
    }
  } catch {
    await toTim(comments.map((c) => c.id));
    await db.scenario.update({ where: { id: scenarioId }, data: { status: "tim_review" } });
    await db.project.update({ where: { id: projectId }, data: { stage: 6, status: "scenario_revision_tim" } });
  }
}
