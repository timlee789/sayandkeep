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
 * What is not a picture (the voice, the words or subtitles, the order, the length, the music) cannot be made
 * by the AI yet: then the whole request goes to Tim as before (status video_comment).
 */

const Plan = z.object({
  scenes: z.array(z.object({ no: z.number(), request: z.string() })),
  other: z.string().nullable(),
});

const SYSTEM = `당신은 SayAndKeep의 영상 고치기 담당입니다. 고객이 완성된 영상을 보고 고칠 곳을 말했습니다.
영상은 장면마다 그림 한 장(일부는 그 그림이 조금 움직이는 영상)과 내레이션, 자막으로 되어 있습니다.

할 일: 고객의 말을 장면별 그림 고치기로 바꿉니다.
- scenes: 다시 그릴 장면 번호(no)와 그 장면 그림에 줄 요청(request, 한국어, 고객의 뜻 그대로 구체적으로).
  예: "세 번째 장면을 더 밝게" → { no: 3, request: "그림 전체를 더 밝게" }.
  번호를 말하지 않으면 '보이는 것'과 '말'로 장면을 찾습니다. 어느 장면인지 정말 알 수 없으면 넣지 않습니다.
  "그림" 장면만 넣습니다("글자 화면"은 다시 그리지 않습니다).
- other: 그림으로 고칠 수 없는 요청(목소리, 말이나 자막 글자, 장면 순서, 길이, 음악, 장면 빼기·넣기, 어느 장면인지 모르는 요청)이 있으면 그 내용을 한국어로 짧게. 없으면 null.`;

/** Plan and start the fix. false: nothing was started (Tim does it, as before). Never throws. */
export async function autoVideoFix(projectId: string, words: string): Promise<boolean> {
  if (!hasClaudeCredentials()) return false;
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (project.making !== "v4" || !project.steps7 || project.aiProvider !== "comfyui") return false;
  const sc = await db.scenario.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { scenes: { orderBy: { order: "asc" } } } });
  if (!sc?.scenes.length) return false;
  const drawn = (c: string | null) => c === "ai_image" || c === "ai_video";
  const list = sc.scenes.map((s, i) => `[${i + 1}] ${drawn(s.choice) ? "그림" : "글자 화면"} / 보이는 것: ${s.visual} / 말: ${s.narration || "(없음)"}`).join("\n");
  const key = `video_fix:${projectId}:${Date.now()}`;
  let plan: z.infer<typeof Plan> | null = null;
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
    plan = res.parsed_output ?? null;
    await db.job.create({
      data: { projectId, type: "video_fix", key, status: plan ? "done" : "fallback", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
    });
  } catch (error) {
    await db.job.create({ data: { projectId, type: "video_fix", key, status: "failed", model: claudeModel(), error: describeError(error) } }).catch(() => null);
    return false;
  }
  // only pictures can be fixed by the AI; anything else (or nothing found) → Tim reads the whole request
  const wanted = (plan?.scenes ?? []).filter((x) => drawn(sc.scenes[x.no - 1]?.choice ?? null) && x.request.trim());
  if (!plan || plan.other?.trim() || !wanted.length) {
    await logEvent(projectId, "video_fix_to_tim", { other: plan?.other ?? null, scenes: wanted.length });
    return false;
  }

  const { queueScene, revisePrompt, scheduleAiJobs } = await import("./aiGen");
  const done: { no: number; request: string }[] = [];
  for (const x of wanted) {
    const s = sc.scenes[x.no - 1];
    const prompt = await revisePrompt(s.aiPrompt ?? s.visual, x.request, true);
    await db.scene.update({ where: { id: s.id }, data: { aiPrompt: prompt } });
    if (await queueScene(s.id, prompt)) done.push(x);
  }
  if (!done.length) return false;
  // the video is made again once the pictures are in (collect.maybeReady → render → back to the customer)
  await db.project.update({ where: { id: projectId }, data: { status: "collecting_assets", videoComment: words.slice(0, 2000) } });
  await logEvent(projectId, "video_comment", { auto: true, scenes: done });
  await scheduleAiJobs(projectId);
  return true;
}
