import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { logEvent } from "./flow";
import { DEFAULT_VOICE } from "./scenePlan";
import { MAIN, scenePrompt, writeCharacter, lookOf } from "./look";
import { queueAllAiScenes, scheduleAiJobs } from "./aiGen";
import { TALK_PREP_SYSTEM, queueCard, screenC, talkPrompt } from "./talking";
import { pickScenarioMood, storyTitle } from "./moodPick";
import { RULES_V12, bibleBlocks, sceneExtras, writeBible, type Bible } from "./sceneBible";

/**
 * Design v4 ② (DEC-035): after Tim's first check (T1) the scenes are made without asking the
 * customer. B1: Claude writes one English scene sentence per picture (the code adds the style
 * sentence and the character card). B2/B3: every picture is drawn from words (Krea2 t2i); with
 * the customer's photo, close-face scenes then get only the face and hair fixed (aiGen).
 */

const PrepSchema = z.object({
  scenes: z.array(
    z.object({
      sceneRef: z.string(),
      aiPrompt: z.string().nullable(),
      people: z.number(),
      motion: z.string().nullable(),
      // rules v1.2: night, dawn, dusk — the colors as paint (null for day or without a bible)
      paint: z.string().nullable(),
    }),
  ),
});

const SYSTEM = `당신은 SayAndKeep의 그림 준비 담당입니다. 확정된 영상 장면마다, 그림 AI에게 줄 영어 장면 문장을 씁니다. 그림체 문장과 주인공 설명(캐릭터 카드)은 코드가 붙이므로 쓰지 않습니다. 글자 화면(title_card) 장면은 aiPrompt를 null로 둡니다.

aiPrompt — 영어 한 단락
- 구도(예: "Close view from the chest up, three-quarter view:", "Wide view from behind:", "Medium shot:"), 장소, 시대, 계절, 빛, 물건(3개 이하), 분위기를 구체적으로. 고객 이야기에 없는 사건이나 물건을 보태지 않습니다.
- 주인공(고객 본인, 지금 나이)이 나오면 그 자리에 ${MAIN}을 정확히 한 번 씁니다. 예: "Close view from the chest up: ${MAIN}, sitting at a wooden kitchen table, soft morning light." 주인공의 얼굴·머리·옷은 쓰지 않습니다(카드에 들어 있음).
- 젊은 시절의 주인공은 ${MAIN}을 쓰지 않고 "a young Korean man in his 20s"처럼 나이와 옷만 적고, 뒷모습이나 멀리 작게 그립니다.
- face가 close인 장면은 얼굴이 잘 보이게(가슴 위, 정면이나 3/4 옆모습). 고개를 들어 올려다보는 자세는 쓰지 않습니다.
- 다른 사람(가족 등)은 얼굴을 작게, 뒷모습이나 멀리. 옷 색을 적습니다. 돌아가신 분은 그리지 않습니다.
- 사람이 없는 장면에는 people, person, figure, man, woman 같은 말을 쓰지 않고 "deserted, empty, quiet"를 씁니다. "No people"이라고 쓰지 않습니다(오히려 사람이 생김).
- 글자·간판 글씨를 그리지 않습니다. 화면 아래 1/4(자막 자리)에는 바닥·길·풀·식탁처럼 무늬가 적은 것이 오게 합니다.

people — 그림 속 사람 수(주인공 포함). 사람이 없으면 0.

paint — 아래에 "장면 그림 규칙 v1.2"가 없으면 null.

motion — 방법이 ai_video인 장면만. 영어 한 문장: 조용히 움직이는 것(커튼, 잎, 풀, 빛, 물결, 아주 느린 카메라 밀기). 인물에게 동작을 시키지 않고 "the person keeps the same pose"를 붙입니다. 다른 장면은 null.`;

/** A story the customer has neither canceled nor erased. */
const OPEN = { canceledAt: null, erasedAt: null };
/** "scene_preparing" longer than this: the site's run was cut off (a Vercel time limit). */
const PREP_STALE_MS = 15 * 60 * 1000;

/** Mac worker: stories whose preparing was cut off. */
export const stalePreparations = () =>
  db.project.findMany({
    where: { making: "v4", status: "scene_preparing", updatedAt: { lt: new Date(Date.now() - PREP_STALE_MS) }, ...OPEN },
    select: { id: true, code: true },
  });

/** Mac worker: prepare it again. When it throws, prepare_failed (once per reason, and anew once the making has started) is what timAlert.ts looks for. */
export async function prepareAgain(projectId: string, prepare: (id: string) => Promise<void> = prepareV4) {
  try {
    await prepare(projectId);
  } catch (e) {
    const error = describeError(e);
    const sc = await db.scenario.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, select: { createdAt: true } });
    // after making_started the story is not prepared again by itself: the same reason is then news
    const started = await db.event.findFirst({ where: { projectId, type: "making_started" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    const since = new Date(Math.max(sc?.createdAt.getTime() ?? 0, started?.createdAt.getTime() ?? 0));
    const before = await db.event.findMany({ where: { projectId, type: "prepare_failed", createdAt: { gte: since } }, select: { detail: true } });
    if (!before.some((x) => (x.detail as { error?: string } | null)?.error === error)) await logEvent(projectId, "prepare_failed", { error });
    throw e;
  }
}

/** T1 passed (Tim approved the scenario): prepare every scene and start the PC. A canceled or erased story is left alone. */
export async function prepareV4(projectId: string) {
  if (!(await db.project.count({ where: { id: projectId, ...OPEN } }))) return;
  const sc = await db.scenario.findFirst({
    where: { projectId, status: "approved" },
    orderBy: { version: "desc" },
    include: { scenes: { orderBy: { order: "asc" } } },
  });
  if (!sc) return;
  let project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  // DEC-038 ② 말하는 영상: photo-like backgrounds with no people, the customer's own voice, no moving pictures
  const talking = project.videoKind === "talking";
  if (!project.character && !talking) {
    await writeCharacter(projectId);
    project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  }
  if (!project.narrationVoice) await db.project.update({ where: { id: projectId }, data: { narrationVoice: DEFAULT_VOICE } });

  // Screen C (DEC-049 3, C4): no scene pictures — every spoken scene shows the story's mood video ("mood")
  const c = screenC(project);
  // 1. Code: every scene is a picture (DEC-033), within the story's counts (DEC-021).
  let images = 0;
  let videos = 0;
  for (const s of sc.scenes) {
    if (c) {
      const choice = s.method === "title_card" ? "title_card" : "mood";
      await db.scene.update({ where: { id: s.id }, data: { choice, choiceShowingIds: [] } });
      s.choice = choice;
      continue;
    }
    let choice = s.method === "title_card" ? "title_card" : s.method === "ai_video" && !talking ? "ai_video" : "ai_image";
    if (choice === "ai_video" && videos >= project.aiVideoMax) choice = "ai_image";
    if (choice === "ai_image" && images >= project.aiImageMax) choice = "title_card";
    if (choice === "ai_video") videos++;
    if (choice === "ai_image") images++;
    await db.scene.update({ where: { id: s.id }, data: { choice, choiceShowingIds: [] } });
    s.choice = choice;
  }

  // 2. Claude: one scene sentence per picture (screen C has none).
  let written = 0;
  if (hasClaudeCredentials() && !c) {
    const refs = sc.scenes.map((s, i) => ({ ref: `SC${i + 1}`, s }));
    // Rules v1.2: the story bible and continuity table first (picture stories only); without it, as before.
    const bible: Bible | null = talking ? null : ((sc.bible as Bible | null) ?? (await writeBible(projectId, sc.id, project, sc.scenes)));
    const content = [
      talking ? "<look>사진처럼 보이는 실사 배경 (사람 없음)</look>" : `<look>${lookOf(project).label}</look>`,
      ...(bible ? bibleBlocks(bible) : []),
      `<scenes>\n${refs
        .map(({ ref, s }) => `[${ref}] 방법: ${s.choice} / face: ${s.face ?? "none"} / 보일 것: ${s.visual} / 들릴 말: ${s.sound === "original" ? s.originalQuote : s.narration || "(없음)"}`)
        .join("\n")}\n</scenes>`,
    ].join("\n\n");
    const key = `scene_plan_v4:${sc.id}:${Date.now()}`;
    try {
      const res = await new Anthropic().beta.messages.parse({
        model: claudeModel(),
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium", format: betaZodOutputFormat(PrepSchema) },
        system: talking ? TALK_PREP_SYSTEM : bible ? SYSTEM + RULES_V12 : SYSTEM,
        messages: [{ role: "user", content }],
      });
      await db.job.create({
        data: { projectId, type: "scene_plan", key, status: res.parsed_output ? "done" : "fallback", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
      });
      const byRef = new Map(refs.map((x) => [x.ref, x.s]));
      for (const it of res.parsed_output?.scenes ?? []) {
        const s = byRef.get(it.sceneRef);
        if (!s || s.choice === "title_card" || !it.aiPrompt?.trim()) continue;
        const people = Math.max(0, Math.round(it.people));
        if (talking) {
          await db.scene.update({ where: { id: s.id }, data: { aiPrompt: talkPrompt(it.aiPrompt), depictsPerson: false, personNote: null, motion: null } });
          written++;
          continue;
        }
        await db.scene.update({
          where: { id: s.id },
          data: {
            aiPrompt: scenePrompt(project, it.aiPrompt, people, sceneExtras(bible, it.sceneRef, s.face, it.paint)),
            depictsPerson: people > 0 || it.aiPrompt.includes(MAIN),
            personNote: it.aiPrompt.includes(MAIN) ? "주인공 (캐릭터 카드)" : null,
            motion: s.choice === "ai_video" ? it.motion?.trim() || null : null,
          },
        });
        written++;
      }
    } catch (error) {
      await db.job.create({ data: { projectId, type: "scene_plan", key, status: "failed", model: claudeModel(), error: describeError(error) } });
    }
  }
  // Screen C (C3, DEC-049 1): the story's mood background and where it changes, chosen from the scenes (one small call)
  if (c && !sc.mood) await pickScenarioMood(sc, await storyTitle(projectId));
  // Without Claude: the Korean scene line goes to the model as it is (Tim can rewrite it on the admin page).
  for (const s of sc.scenes) {
    if (s.choice === "title_card" || s.choice === "mood") continue;
    const now = await db.scene.findUniqueOrThrow({ where: { id: s.id } });
    if (!now.aiPrompt) await db.scene.update({ where: { id: s.id }, data: { aiPrompt: talking ? talkPrompt(now.visual) : scenePrompt(project, now.visual, now.depictsPerson ? 1 : 0) } });
  }

  // DEC-042 D2: who reads it (A7). The pictures are made meanwhile in every case.
  //   self_read     → the customer reads now, in 30-second blocks ("reading"; ② always read before)
  //   self_original → the Mac worker cuts the first recording per scene ("voice_cutting"); what it cannot find, the customer reads
  //   typecast (①)  → Tim's narrator; a video with real-voice scenes first finds them in the recording ("voice_cutting")
  //   self_read, read already in the popup at 3 대본 녹음 (Tim 2026-12-06) → cut per scene first ("voice_cutting"); the rest is read after
  const voice = (await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { narrationVoice: true } })).narrationVoice;
  const readFirst = voice === "self_read" && (await db.scriptRead.count({ where: { projectId, status: "ok" } })) > 0;
  // Tim 2026-12-06: 내가 들어가는 영상 with 성우 → Tim's Typecast narration, as in 애니메이션 영상
  const reads = !readFirst && (voice === "self_read" || voice === "self" || (talking && voice !== "self_original" && voice !== "typecast"));
  const cuts = readFirst || voice === "self_original" || (!reads && sc.scenes.some((s) => s.sound === "original" && s.originalTellingId));
  const status = reads ? "reading" : cuts ? "voice_cutting" : "collecting_assets";
  const going = await db.project.updateMany({ where: { id: projectId, ...OPEN }, data: { stage: 8, status, ...(talking && reads && voice !== "self_read" ? { narrationVoice: "self_read" } : {}) } });
  if (!going.count) return; // canceled or erased meanwhile: no pictures
  await logEvent(projectId, "making_started", { scenarioId: sc.id, written, images, videos: talking ? 0 : videos, kind: talking ? "talking" : "picture", voice, next: status });
  if (reads) {
    const { addText } = await import("./texts");
    await addText(projectId, "reading_ready").catch(() => null);
  }
  const queued = (await queueAllAiScenes(projectId)) + (talking && (await queueCard(projectId)) ? 1 : 0);
  if (queued > 0) await scheduleAiJobs(projectId);
}
