import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { claudeModel } from "./ai";
import { logClaude } from "./cost";

/**
 * Scene picture rules v1.2 (vault 02_기획 RULES-장면그림-이야기일관성규칙-v1.2, tests T51 · T52): before the scene
 * sentences, one Claude call writes the story bible (eras, places with 3 short markers, people, objects) and the
 * continuity table (per scene: place, who, time, light, what it does in the story). The scene call reads both, so
 * every picture of one story is the same world; dark scenes get a paint sentence instead of the bright fixed colors.
 */

export const LIGHTS = ["day", "dawn", "dusk", "night", "dim_indoor"] as const;

export const BibleSchema = z.object({
  eras: z.array(z.object({ id: z.string(), desc_en: z.string() })),
  places: z.array(z.object({ id: z.string(), name_ko: z.string(), desc_en: z.string(), anchor_en: z.string() })),
  people: z.array(z.object({ id: z.string(), name_ko: z.string(), desc_en: z.string() })),
  objects: z.array(z.object({ id: z.string(), name_ko: z.string(), desc_en: z.string() })),
  world_en: z.string(),
  never: z.array(z.string()),
  scenes: z.array(
    z.object({
      ref: z.string(),
      era: z.string(),
      place: z.string(),
      who: z.array(z.string()),
      time_en: z.string(),
      light: z.enum(LIGHTS),
      link: z.enum(["same", "same-later", "new", "return"]),
      returnTo: z.string().nullable(),
      beat_ko: z.string(),
      show_ko: z.string(),
    }),
  ),
});
export type Bible = z.infer<typeof BibleSchema> & { v: number };

const BIBLE_SYSTEM = `당신은 SayAndKeep의 그림 준비 담당입니다. 고객 한 사람의 이야기는 한 사람이 사는 한 세상입니다. 장면 그림이 같은 집·같은 사람·같은 시대로 이어지도록, 그리기 전에 "이야기 설정표"와 "장면 연결표"를 만듭니다.

이야기 설정표 (영어 묘사는 그림 AI에 그대로 붙일 수 있게)
- eras: 이야기의 시대 [{id:"E1", desc_en}] — 시대 단어(연도·나라·도시/시골)를 꼭 넣습니다.
- places: 이야기 속 장소 [{id:"P1", name_ko, desc_en, anchor_en}]
  - desc_en: 2~3문장. 구조, 재료, 색, 크기. 창밖은 안개·나무·하늘로만 적고 거리·가게·간판을 쓰지 않습니다.
  - anchor_en: 그 장소를 알아보게 하는 짧은 명사구 3개, 색 + 물건, 쉼표로. 예: "a worn brown fabric armchair, beige walls, thin white curtains". 크고 눈에 띄고, 장면마다 화면에 들어올 만한 것으로. 글자·숫자가 있는 물건은 고르지 않습니다.
  - 같은 곳은 하나의 ID. 실내와 그 바깥(가게 안과 가게 앞 거리)은 다른 장소입니다.
- people: [{id, name_ko, desc_en}] — H0은 주인공(지금 나이)이며 desc_en은 "MAIN"이라고만 씁니다(캐릭터 카드를 코드가 붙임). 다른 사람(H1…)은 나이·키·머리·옷 색 2가지만, 얼굴 생김새는 쓰지 않습니다. 돌아가신 분은 넣지 않습니다.
- objects: 여러 장면에 나오는 물건 [{id:"O1", name_ko, desc_en}].
- world_en: 늘 맞아야 하는 사실 한 단락(지역, 생활 수준, 계절 경향, 그 시대에 없는 물건 금지).
- never: 이 이야기에서 그리면 안 되는 것 (한국어 목록).
- 고객 이야기에 근거가 없는 것은 그 시대·지역에서 가장 흔한 모습으로 정하고 name_ko 끝에 "(가정)"을 붙입니다. 이야기에 없는 사건·사람을 만들지 않습니다.
- 장소 수를 줄입니다: 10장면이면 보통 3~5곳.

장면 연결표 (장면마다, 글자 화면도 포함)
- ref, era, place(장소 ID, 없으면 "-"), who(사람 ID 목록), time_en(하루 중 언제·계절·빛, 영어), light, link, returnTo, beat_ko, show_ko.
- light: "day" · "dawn"(새벽) · "dusk"(저녁 해 질 녘) · "night"(밤) · "dim_indoor"(낮이지만 어두운 실내) 중 하나. 대본의 시간과 감정에서 정하고, 근거가 없으면 "day".
- link: "same" 바로 앞 장면과 같은 곳에서 이어짐 · "same-later" 같은 곳, 시간 지남 · "new" 새 장소 · "return" 전에 나온 곳으로 돌아옴(returnTo에 그 장면 ref, 아니면 null).
- beat_ko: 이 장면이 이야기에서 하는 일 한 줄. show_ko: 눈에 보이는 것 한 줄.
- 대본 줄이 감정·생각처럼 추상적이면 show_ko를 이야기 속 구체적인 장소·물건·행동과 자세로 바꿉니다. 이야기 밖의 상징(나비, 폭풍, 갈림길, 시계 등)으로 바꾸지 않습니다.
- show_ko에는 그 장면에서 들리는 말의 명사(장소·물건·사람) 중 적어도 하나가 보이게 합니다.`;

/** Added to makeV4's SYSTEM when the story has a bible (rules v1.2 3절). */
export const RULES_V12 = `

장면 그림 규칙 v1.2 — 이야기 설정표(<story_bible>)와 장면 연결표(<continuity>)가 있습니다. 아래는 위 규칙보다 우선합니다.
1. aiPrompt 순서: ① 시간·빛 한 문장(예: "Foggy blue-gray dawn, the room still dim.") ② 구도 ③ 사람과 자세·행동·표정(예: "hunched forward, elbows on knees, head down", "eyes closed, hands pressed together in prayer") ④ 들릴 말에 나오는 물건 1~2개(설정표 objects의 desc_en을 짧게). 장소의 구조·가구는 쓰지 않습니다(코드가 장소 표지를 붙임).
2. 연결표의 show_ko와 beat_ko를 따릅니다. 장면의 감정이 빛과 자세·표정으로 보이게 합니다. face 지시(close/far)를 지킵니다.
3. 연결표 who에 있는 사람만 그립니다. 가게·거리에 손님·직원·행인을 보태지 않습니다("deserted"를 씁니다).
4. 창밖은 "thick fog", "blurred trees", "pale sky"로만. 거리·가게·간판·차를 쓰지 않습니다. 숫자·글씨가 있는 물건(달력, 펼친 장부, 시계, 신문)은 멀리 작게, 덮어 두거나 뒤로 돌려서 그립니다.
5. paint — 연결표 light가 day가 아니면 반드시, 그림의 색을 물감으로 말하는 영어 한 문장. 빛 단어("dark", "dim")만으로는 그림이 어두워지지 않습니다. 예:
   - night: "Painted almost entirely in deep navy and charcoal tones, the room in darkness, dark floor; one small pool of warm yellow lamplight falls on the table only."
   - dawn: "Painted almost entirely in cold slate-blue and blue-gray tones, the room dim and shadowed; only the window glows a faint pale gray."
   - dusk: "Painted in dusky violet, slate-blue and muted gray tones with long dark blue shadows; only a thin band of faded orange left in the sky."
   - dim_indoor: "Painted mostly in muted gray-brown and dark olive tones, deep shadows in the corners; soft light from the window only."
   밤 실내는 바닥 색도 적습니다. light가 day이면 paint는 null.
6. 꾸밈말(beautiful, cinematic, epic, 8k)을 쓰지 않습니다.`;

const said = (s: { sound: string | null; originalQuote: string | null; narration: string | null }) =>
  (s.sound === "original" ? s.originalQuote : s.narration) || "(없음)";

type SceneIn = { visual: string; face: string | null; choice: string | null; sound: string | null; originalQuote: string | null; narration: string | null };

/** One Claude call; the bible is saved on the scenario. Returns null when it fails (the scenes are then written as before). */
export async function writeBible(projectId: string, scenarioId: string, project: { topic: string | null; character: string | null }, scenes: SceneIn[]): Promise<Bible | null> {
  const content = [
    `<topic>${project.topic ?? ""}</topic>`,
    `<main_character_card>${project.character ?? ""}</main_character_card>`,
    `<scenes>\n${scenes
      .map((s, i) => `[SC${i + 1}] 방법: ${s.choice} / face: ${s.face ?? "none"} / 보일 것: ${s.visual} / 들릴 말: ${said(s)}`)
      .join("\n")}\n</scenes>`,
  ].join("\n\n");
  try {
    const res = await new Anthropic().beta.messages.parse({
      model: claudeModel(),
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(BibleSchema) },
      system: BIBLE_SYSTEM,
      messages: [{ role: "user", content }],
    });
    await logClaude(projectId, "scene_bible", res);
    if (!res.parsed_output) return null;
    const bible: Bible = { v: 1, ...res.parsed_output };
    await db.scenario.update({ where: { id: scenarioId }, data: { bible } });
    return bible;
  } catch (error) {
    await logClaude(projectId, "scene_bible", null, error);
    return null;
  }
}

/** The bible and table as the scene call reads them. */
export function bibleBlocks(bible: Bible) {
  const { scenes, v: _v, ...rest } = bible;
  void _v;
  return [`<story_bible>\n${JSON.stringify(rest, null, 1)}\n</story_bible>`, `<continuity>\n${JSON.stringify(scenes, null, 1)}\n</continuity>`];
}

/** What the code adds to one scene's prompt: the place markers (2 for a close face) and the paint sentence (not for day). */
export function sceneExtras(bible: Bible | null, ref: string, face: string | null, paint: string | null | undefined) {
  const row = bible?.scenes.find((x) => x.ref === ref);
  if (!bible || !row) return {};
  const marks = bible.places.find((p) => p.id === row.place)?.anchor_en ?? "";
  const anchor = (face === "close" ? marks.split(",").slice(0, 2) : marks.split(",")).map((x) => x.trim()).filter(Boolean).join(", ");
  return { anchor: anchor || null, paint: row.light === "day" ? null : paint?.trim() || null };
}
