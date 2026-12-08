import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { logEvent } from "./flow";
import { DEFAULT_MOOD, MOODS, MOOD_LABEL, cleanChanges, readMoodPlan, type MoodPlan } from "./mood";

/**
 * Screen C, C3 (DEC-049 1, design §3 고르기): Claude reads the scenes and chooses the story's mood from the library,
 * and at most two places where it changes (night → dawn …). One small call per scenario (about $0.02), stored on
 * Scenario.mood; the render dissolves 2 s at each change. Without Claude, or if it fails: DEFAULT_MOOD, not stored.
 */

const MoodPickSchema = z.object({
  main: z.enum(MOODS),
  why: z.string(),
  changes: z.array(z.object({ scene: z.number(), mood: z.enum(MOODS), why: z.string() })),
});

export const MOOD_PICK_SYSTEM = `당신은 SayAndKeep의 영상 구성 작가입니다. 고객(주로 어르신)이 자기 이야기를 직접 읽는 영상의 배경에 깔 분위기 영상을 고릅니다.
배경은 이야기 내용을 그대로 보여 주지 않습니다. 사람 없는 풍경 영상(하늘·빛·날씨·물)을 살짝 흐리게 깔아, 들리는 말의 느낌만 전합니다. 화면 오른쪽에는 말하는 고객이, 왼쪽에는 큰 자막이 나옵니다.

고를 수 있는 분위기 (이 열 가지 가운데서만)
${MOODS.map((m) => `- ${m}: ${MOOD_LABEL[m]}`).join("\n")}

할 일
- main: 이야기 전체(특히 앞부분)의 느낌에 가장 맞는 분위기 하나.
- 이야기에 때와 날씨가 분명하면(예: "눈 오는 밤", "새벽 장사", "비 오는 날") 그것을 따르고, 분명하지 않으면 말의 느낌(그리움, 감사, 다짐, 평온, 설렘)에 맞춥니다.
- changes: 이야기 안에서 때·날씨·자리·마음의 느낌이 크게 바뀌는 곳이 있으면 그 장면 번호(scene)와 새 분위기를 적습니다. 최대 2곳. 바뀜이 뚜렷하지 않으면 비워 둡니다 — 비워 두는 것이 보통입니다. 배경이 자주 바뀌면 산만합니다.
- 바뀌는 장면이 시작될 때 새 분위기가 2초에 걸쳐 녹아 들어옵니다. 글자 화면 장면과 첫 말하는 장면에서는 바꾸지 않습니다. 바뀌는 곳끼리, 그리고 첫 말하는 장면과 첫 바뀜 사이는 두 장면 이상 떨어지게 합니다.
- 슬픈 이야기라도 너무 어둡지 않게, 어르신이 보시기 편안한 쪽으로 고릅니다.
- why: 고른 까닭을 한 문장으로 (관리자가 봄). 외래어와 이모지를 쓰지 않습니다.`;

/** the title the customer chose (confirmed plan), as the scenario writer sees it */
export async function storyTitle(projectId: string) {
  return (await db.plan.findFirst({ where: { projectId, status: "confirmed" }, orderBy: { version: "desc" }, select: { chosenTitle: true } }))?.chosenTitle ?? null;
}

type ScenarioWithScenes = { id: string; projectId: string; scenes: { id: string; order: number; choice: string | null; method: string; visual: string; narration: string; sound: string; originalQuote: string | null }[] };

/** choose the mood for this scenario with Claude and store it; null when there is no Claude or the call fails */
export async function pickScenarioMood(sc: ScenarioWithScenes, title?: string | null): Promise<MoodPlan | null> {
  if (!hasClaudeCredentials()) return null;
  const scenes = [...sc.scenes].sort((a, b) => a.order - b.order);
  const isTitle = (s: (typeof scenes)[number]) => (s.choice ?? s.method) === "title_card";
  const content = [
    title ? `<title>${title}</title>` : "",
    `<scenes>\n${scenes
      .map((s, i) => `[${i + 1}] ${isTitle(s) ? "글자 화면 / " : ""}보일 것: ${s.visual} / 들릴 말: ${s.sound === "original" ? s.originalQuote : s.narration || "(없음)"}`)
      .join("\n")}\n</scenes>`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const key = `mood_pick:${sc.id}:${Date.now()}`;
  let res;
  try {
    res = await new Anthropic().beta.messages.parse({
      model: claudeModel(),
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(MoodPickSchema) },
      system: MOOD_PICK_SYSTEM,
      messages: [{ role: "user", content }],
    });
  } catch (error) {
    await db.job.create({ data: { projectId: sc.projectId, type: "mood_pick", key, status: "failed", model: claudeModel(), error: describeError(error) } }).catch(() => {});
    return null;
  }
  const out = res.parsed_output;
  try {
    await db.job.create({
      data: { projectId: sc.projectId, type: "mood_pick", key, status: out ? "done" : "fallback", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, error: out ? null : `stop_reason=${res.stop_reason}` },
    });
    if (!out) return null;
    const changes = cleanChanges(out.main, out.changes, scenes.map((s) => ({ id: s.id, title: isTitle(s) })));
    const plan: MoodPlan = { main: out.main, changes, by: "ai", why: out.why.trim() };
    await db.scenario.update({ where: { id: sc.id }, data: { mood: JSON.parse(JSON.stringify(plan)) } });
    await logEvent(sc.projectId, "mood_picked", { scenarioId: sc.id, ...plan, asked: out.changes.map((c) => ({ scene: c.scene, mood: c.mood, why: c.why })) });
    return plan;
  } catch (error) {
    console.warn(`[mood] ${sc.projectId}: could not keep the mood: ${describeError(error)}`);
    return null;
  }
}

/** the scenario's mood: as stored, else chosen now (and stored), else DEFAULT_MOOD (not stored, so a later render tries again) */
export async function scenarioMood(scenarioId: string): Promise<MoodPlan> {
  const sc = await db.scenario.findUnique({ where: { id: scenarioId }, include: { scenes: true } });
  const stored = readMoodPlan(sc?.mood);
  if (stored) return stored;
  const picked = sc ? await pickScenarioMood(sc, await storyTitle(sc.projectId)) : null;
  return picked ?? { main: DEFAULT_MOOD, changes: [], by: "default" };
}
