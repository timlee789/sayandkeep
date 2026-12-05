import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";

/**
 * Stage 7 (DEC-007, 영상 제작 준비 단계 설계 v1 §3): decide with the customer
 * how each scene is really shown. Code proposes a choice per scene (customer
 * media → shoot → AI → title card); Claude writes, for every scene, a plain
 * shooting guide for the customer and a prompt draft for the AI picture, so a
 * choice can be switched without waiting. Payment comes after this stage.
 */

export const CHOICES = ["customer_media", "shoot_self", "shoot_tim", "ai_image", "ai_video", "title_card"] as const;
export type Choice = (typeof CHOICES)[number];
export const CHOICE_LABEL: Record<Choice, string> = {
  customer_media: "보여 주신 사진·영상 쓰기",
  shoot_self: "제가 찍을게요",
  shoot_tim: "담당자가 찍기",
  ai_image: "AI로 그려 주세요",
  ai_video: "AI로 짧은 영상을 만들어 주세요",
  title_card: "글자로 보여 주세요",
};
/** DEC-008: Typecast is the default; the customer's own voice is an option. */
export const DEFAULT_VOICE = "typecast";
export const VOICE_LABEL: Record<string, string> = {
  typecast: "AI 목소리로 읽어 주세요",
  self: "제 목소리로 직접 읽을게요",
  mix: "제가 전에 한 말을 쓰고, 나머지는 AI 목소리로",
  self_read: "제가 다시 읽을게요 (30초 묶음)", // DEC-042 D2
  self_original: "제 목소리 그대로 (처음 녹음을 장면마다 잘라 씀)",
};

/** Always added to AI prompts, whatever was written (DEC-007 rule 4). */
export const AI_GUARD =
  "no recognizable faces, faces turned away or out of frame, no text or letters, not photorealistic portrait of any real person";

export function proposeChoice(method: string, showingIds: string[]): Choice {
  if (method === "customer_media" && showingIds.length) return "customer_media";
  if (method === "shoot") return "shoot_self";
  if (method === "ai_video") return "ai_video";
  if (method === "ai_image") return "ai_image";
  if (method === "title_card") return "title_card";
  return showingIds.length ? "customer_media" : "ai_image";
}

const PrepSchema = z.object({
  scenes: z.array(
    z.object({
      sceneRef: z.string(),
      shotGuide: z.string().nullable(),
      aiPrompt: z.string().nullable(),
      depictsPerson: z.boolean(),
      personNote: z.string().nullable(),
    }),
  ),
});

const SYSTEM = `당신은 SayAndKeep의 촬영·그림 준비 담당입니다. 영상 시나리오의 장면마다 두 가지를 준비합니다. 고객(주로 어르신)이 장면마다 "직접 찍을지, AI로 그릴지"를 고르면 바로 쓸 수 있게 둘 다 씁니다. 글자 화면 장면은 둘 다 null.

1. shotGuide — 고객이 휴대폰으로 직접 찍을 때 볼 안내. 존댓말, 쉬운 말, 3줄 이내:
   무엇을 찍는지 / 어디서 어떻게(휴대폰을 가로로, 흔들리지 않게, 10초쯤) / 피할 것.
   지금은 찍을 수 없는 과거 장면이면 지금 남아 있는 것(그 장소, 물건, 손)으로 대신 찍는 방법을 적습니다. 정말 방법이 없으면 null.
2. aiPrompt — 그림을 만드는 AI에게 줄 영어 프롬프트 한 단락. 장면의 시대, 장소, 빛, 물건, 분위기를 구체적으로. 그림체는 style에 주어진 것을 따릅니다.
   - 실제 사람은 뒷모습, 손, 멀리 있는 실루엣으로만. 얼굴을 알아볼 수 있게 그리지 않습니다. 돌아가신 분은 그리지 않습니다.
   - 글자, 간판 글씨를 그리지 않습니다.
   - 고객 이야기에 없는 사건이나 물건을 보태지 않습니다.
3. depictsPerson — 그 장면에 실제 인물(고객 본인, 가족, 이야기 속 사람)이 나오면 true. personNote에 누구인지 짧게 (예: "젊은 시절의 고객 본인, 뒷모습").`;

/** Prepare the stage-7 plan for the approved scenario. Runs in the background. Never throws. */
export async function prepareScenePlan(projectId: string) {
  const sc = await db.scenario.findFirst({
    where: { projectId, status: "approved" },
    orderBy: { version: "desc" },
    include: { scenes: { orderBy: { order: "asc" } } },
  });
  if (!sc) return;
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });

  if (!project.narrationVoice) {
    await db.project.update({ where: { id: projectId }, data: { narrationVoice: DEFAULT_VOICE } });
  }

  // 1. Code: proposed choice per scene, within the story's AI counts (DEC-021):
  //    moving scenes past the count become pictures, pictures past the count become title cards.
  let images = sc.scenes.filter((s) => s.choice === "ai_image").length;
  let videos = sc.scenes.filter((s) => s.choice === "ai_video").length;
  for (const s of sc.scenes) {
    if (s.choice) continue;
    const ids = (s.showingIds as string[]) ?? [];
    let choice = proposeChoice(s.method, ids);
    const capped = project.flow === "v9";
    if (capped && choice === "ai_video" && videos >= project.aiVideoMax) choice = "ai_image";
    if (capped && choice === "ai_image" && images >= project.aiImageMax) choice = "title_card";
    if (choice === "ai_video") videos++;
    if (choice === "ai_image") images++;
    await db.scene.update({ where: { id: s.id }, data: { choice, choiceShowingIds: ids } });
  }

  // 2. Claude: shooting guide and AI prompt for every scene.
  if (hasClaudeCredentials()) {
    const refs = sc.scenes.map((s, i) => ({ ref: `SC${i + 1}`, s }));
    const content = [
      `<style>${project.aiStyle}</style>`,
      `<scenes>\n${refs
        .map(
          ({ ref, s }) =>
            `[${ref}] 방법 제안: ${s.method} / 보일 것: ${s.visual} / 들릴 말: ${s.sound === "original" ? s.originalQuote : s.narration || "(없음)"}`,
        )
        .join("\n")}\n</scenes>`,
    ].join("\n\n");
    const key = `scene_plan:${sc.id}:${Date.now()}`;
    try {
      const res = await new Anthropic().beta.messages.parse({
        model: claudeModel(),
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium", format: betaZodOutputFormat(PrepSchema) },
        system: SYSTEM,
        messages: [{ role: "user", content }],
      });
      const ok = Boolean(res.parsed_output);
      await db.job.create({
        data: {
          projectId,
          type: "scene_plan",
          key,
          status: ok ? "done" : "fallback",
          model: res.model,
          inputTokens: res.usage.input_tokens,
          outputTokens: res.usage.output_tokens,
        },
      });
      const byRef = new Map(refs.map((x) => [x.ref, x.s]));
      for (const it of res.parsed_output?.scenes ?? []) {
        const s = byRef.get(it.sceneRef);
        if (!s) continue;
        await db.scene.update({
          where: { id: s.id },
          data: {
            shotGuide: it.shotGuide?.trim() || null,
            aiPrompt: it.aiPrompt?.trim() ? withGuard(it.aiPrompt.trim()) : null,
            depictsPerson: it.depictsPerson,
            personNote: it.personNote?.trim() || null,
          },
        });
      }
    } catch (error) {
      await db.job.create({
        data: { projectId, type: "scene_plan", key, status: "failed", model: claudeModel(), error: describeError(error) },
      });
    }
  }

  await db.project.update({ where: { id: projectId }, data: { stage: 7, status: "scene_planning" } });
  await db.event.create({ data: { projectId, type: "scene_plan_ready", detail: { scenarioId: sc.id } } });
}

export const withGuard = (prompt: string) => (prompt.includes(AI_GUARD) ? prompt : `${prompt}\n\nAvoid: ${AI_GUARD}.`);

/** AI pictures and moving scenes still free in this story (DEC-021), not counting `exceptSceneId`. */
export async function aiLeft(projectId: string, exceptSceneId?: string) {
  const [project, scenes] = await Promise.all([
    db.project.findUniqueOrThrow({ where: { id: projectId } }),
    db.scene.findMany({ where: { scenario: { projectId, status: "approved" }, id: exceptSceneId ? { not: exceptSceneId } : undefined } }),
  ]);
  const images = scenes.filter((s) => s.choice === "ai_image").length;
  const videos = scenes.filter((s) => s.choice === "ai_video").length;
  return { images: project.aiImageMax - images, videos: project.aiVideoMax - videos, imageMax: project.aiImageMax, videoMax: project.aiVideoMax };
}

/** What still blocks "이렇게 정할게요" (code only). */
export async function planIssues(projectId: string) {
  const [sc, project, showings] = await Promise.all([
    db.scenario.findFirst({
      where: { projectId, status: "approved" },
      orderBy: { version: "desc" },
      include: { scenes: { orderBy: { order: "asc" } } },
    }),
    db.project.findUniqueOrThrow({ where: { id: projectId } }),
    db.showing.findMany({ where: { projectId } }),
  ]);
  const issues: string[] = [];
  if (!sc) return ["확정된 시나리오가 없습니다."];
  if (!project.narrationVoice) issues.push("내레이션 목소리를 골라 주세요.");
  const okShowing = (id: string) => showings.some((x) => x.id === id && x.familyOk !== false);
  sc.scenes.forEach((s, i) => {
    if (!s.choice) issues.push(`장면 ${i + 1}을 어떻게 보여 줄지 골라 주세요.`);
    if (s.choice === "customer_media" && !((s.choiceShowingIds as string[] | null) ?? []).some(okShowing)) {
      issues.push(`장면 ${i + 1}에 쓸 사진이 없어요. 사진을 올리시거나 다른 방법을 골라 주세요.`);
    }
  });
  const images = sc.scenes.filter((s) => s.choice === "ai_image").length;
  const videos = sc.scenes.filter((s) => s.choice === "ai_video").length;
  if (project.flow === "v9" && images > project.aiImageMax) issues.push(`그림은 ${project.aiImageMax}장까지예요. ${images - project.aiImageMax}장을 사진이나 글자로 바꿔 주세요.`);
  if (project.flow === "v9" && videos > project.aiVideoMax) issues.push(`움직이는 장면은 ${project.aiVideoMax}개까지예요. ${videos - project.aiVideoMax}개를 그림으로 바꾸시거나 더 받으세요.`);
  // Ask only when an AI scene will really start from the customer's photo (aiGen refPhoto, Tim 2026-12-03).
  const photoOf = (s: { showingIds: unknown; choiceShowingIds: unknown }) => {
    const picked = (s.choiceShowingIds as string[] | null) ?? [];
    return (picked.length ? picked : ((s.showingIds as string[] | null) ?? [])).some((id) => showings.some((x) => x.id === id && x.familyOk !== false && x.mime.startsWith("image/")));
  };
  const aiFromPhoto = sc.scenes.some((s) => (s.choice === "ai_image" || s.choice === "ai_video") && photoOf(s));
  if (aiFromPhoto && project.aiRefConsent === null) {
    issues.push("보여 주신 사진을 AI 그림의 참고로 써도 될지 알려 주세요.");
  }
  return issues;
}
