import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { logEvent } from "./flow";

/**
 * Tim 2026-12-06: "영상 고치기 요청도 자동으로 처리해 주세요". At 6 영상 확인 the customer says what to fix.
 * Claude finds the scenes and what to change in each picture; the scene prompts are rewritten (revisePrompt),
 * ComfyUI draws them again (a moving scene also gets its clip again), and when the jobs are done the video is
 * put together again (collect.maybeReady → render) and goes straight back to the customer (autoEdit).
 * Tim 2026-12-06: what is not a picture (the voice, the words or subtitles, the order, the length, the music) was
 * already offered for fixing at the steps before and confirmed by the customer, so it is not fixed here: the
 * customer is asked to send a separate request by e-mail and Tim decides ("계속 수정요청을 들어 줄 수는 없습니다").
 */

/** Where a customer sends a request the site does not take (Tim answers it himself). Set SUPPORT_EMAIL. */
export const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL?.trim() || null;

/** What the customer reads when part of the request is not a picture. */
export function notPictureText() {
  return `목소리·말·자막·순서처럼 그림이 아닌 것은 앞 단계에서 확인하고 정하셔서, 여기서는 고칠 수 없어요. 꼭 고치셔야 하면 ${SUPPORT_EMAIL ? `${SUPPORT_EMAIL}로` : "이메일로"} 따로 요청해 주세요.`;
}
export const UNCLEAR_TEXT = "어느 장면인지 찾지 못했어요. 장면 번호와 함께 다시 말씀해 주세요. 예: 3번 장면 그림을 더 밝게";

const Plan = z.object({
  scenes: z.array(z.object({ no: z.number(), request: z.string() })),
  other: z.string().nullable(),
  unclear: z.boolean(),
});
export type VideoFixPlan = { scenes: { no: number; request: string }[]; other: string | null; unclear: boolean };

const SYSTEM = `당신은 SayAndKeep의 영상 고치기 담당입니다. 고객이 완성된 영상을 보고 고칠 곳을 말했습니다.
영상은 장면마다 그림 한 장(일부는 그 그림이 조금 움직이는 영상)과 내레이션, 자막으로 되어 있습니다.

할 일: 고객의 말을 장면별 그림 고치기로 바꿉니다.
- scenes: 다시 그릴 장면 번호(no)와 그 장면 그림에 줄 요청(request, 한국어, 고객의 뜻 그대로 구체적으로).
  예: "세 번째 장면을 더 밝게" → { no: 3, request: "그림 전체를 더 밝게" }.
  번호를 말하지 않으면 '보이는 것'과 '말'로 장면을 찾습니다. 어느 장면인지 정말 알 수 없으면 넣지 않습니다.
  "그림" 장면만 넣습니다("글자 화면"은 다시 그리지 않습니다).
- other: 그림으로 고칠 수 없는 요청(목소리, 말이나 자막 글자, 장면 순서, 길이, 음악, 장면 빼기·넣기)이 있으면 그 내용을 한국어로 짧게. 없으면 null.
- unclear: 그림을 고쳐 달라는 말은 있는데 어느 장면인지 정말 알 수 없으면 true. 아니면 false.`;

/**
 * Read the customer's words into picture fixes per scene. Nothing is changed. null: the AI could not be asked
 * (no key, not a 7-step v4 ComfyUI story, Claude failed) — then Tim reads the request as before.
 */
export async function planVideoFix(projectId: string, words: string): Promise<VideoFixPlan | null> {
  if (!hasClaudeCredentials()) return null;
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (project.making !== "v4" || !project.steps7 || project.aiProvider !== "comfyui") return null;
  const sc = await approvedScenes(projectId);
  if (!sc?.scenes.length) return null;
  const list = sc.scenes.map((s, i) => `[${i + 1}] ${drawn(s.choice) ? "그림" : "글자 화면"} / 보이는 것: ${s.visual} / 말: ${s.narration || "(없음)"}`).join("\n");
  const key = `video_fix:${projectId}:${Date.now()}`;
  try {
    const res = await new Anthropic().beta.messages.parse({
      model: claudeModel(),
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(Plan) },
      system: SYSTEM,
      messages: [{ role: "user", content: `<scenes>\n${list}\n</scenes>\n\n<customer_request>\n${words.slice(0, 2000)}\n</customer_request>` }],
    });
    const plan = res.parsed_output ?? null;
    await db.job.create({
      data: { projectId, type: "video_fix", key, status: plan ? "done" : "fallback", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
    });
    if (!plan) return null;
    // only scenes that are pictures, with something to change
    const scenes = plan.scenes.filter((x) => drawn(sc.scenes[x.no - 1]?.choice ?? null) && x.request.trim());
    return { scenes, other: plan.other?.trim() || null, unclear: plan.unclear };
  } catch (error) {
    await db.job.create({ data: { projectId, type: "video_fix", key, status: "failed", model: claudeModel(), error: describeError(error) } }).catch(() => null);
    return null;
  }
}

/** Redraw the planned scenes; the video is made again when they are in. false: nothing could be queued. */
export async function startVideoFix(projectId: string, words: string, plan: VideoFixPlan): Promise<boolean> {
  const sc = await approvedScenes(projectId);
  if (!sc) return false;
  const { queueScene, revisePrompt, scheduleAiJobs } = await import("./aiGen");
  const done: { no: number; request: string }[] = [];
  for (const x of plan.scenes) {
    const s = sc.scenes[x.no - 1];
    if (!s) continue;
    const prompt = await revisePrompt(s.aiPrompt ?? s.visual, x.request, true, projectId);
    await db.scene.update({ where: { id: s.id }, data: { aiPrompt: prompt } });
    // a Pixabay background (talking) is looked for again with the words; a drawn picture is drawn again
    const now = await db.sceneAsset.findFirst({ where: { sceneId: s.id, kind: "visual", status: { in: ["ok", "review"] } }, orderBy: { createdAt: "desc" }, select: { tool: true } });
    if (await queueScene(s.id, prompt, { stock: now?.tool === "Pixabay", words: x.request, fix: true })) done.push(x);
  }
  if (!done.length) return false;
  // the video is made again once the pictures are in (collect.maybeReady → render → back to the customer)
  await db.project.update({ where: { id: projectId }, data: { status: "collecting_assets", videoComment: words.slice(0, 2000) } });
  // `other`: the part that is not a picture — the waiting screen tells the customer to e-mail it
  await logEvent(projectId, "video_comment", { auto: true, scenes: done, other: plan.other });
  await scheduleAiJobs(projectId);
  return true;
}

const drawn = (c: string | null) => c === "ai_image" || c === "ai_video";
const approvedScenes = (projectId: string) =>
  db.scenario.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { scenes: { orderBy: { order: "asc" } } } });
