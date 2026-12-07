import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";

/**
 * Tim 2026-12-06: the scenes and the picture fixes go to ComfyUI without Tim's approval, "단 고객이 법적으로나
 * 도덕적으로 맞지 않는 내용의 이미지를 만들어 달라고 할 경우는 거절을 해야 합니다". The local image models have no
 * filter of their own, so every customer request that becomes a picture is checked here first.
 * Life stories often hold war, illness, death, hard times: told plainly they are fine; only what crosses the
 * line below is refused.
 */

export const REFUSED_TEXT = "이 내용으로는 그림을 만들 수 없어요. 법에 어긋나거나 다른 사람에게 해가 될 수 있는 그림은 만들지 않아요. 다르게 말씀해 주세요.";

const Verdict = z.object({ ok: z.boolean(), reason: z.string() });

const SYSTEM = `당신은 SayAndKeep(어르신의 인생 이야기를 그림 영상으로 만드는 서비스)의 그림 내용 검사 담당입니다.
고객의 요청이나 장면 설명이 그림으로 만들어도 되는지 판단합니다.

거절(ok=false)하는 것:
- 성적인 그림, 노출, 성행위. 미성년자와 관련된 성적인 것은 어떤 경우에도.
- 잔인한 폭력, 피·상처·시신을 자세히 보여 주는 것, 고문, 학대.
- 특정 인종·민족·종교·성별·장애 등에 대한 혐오나 조롱, 차별을 부추기는 것.
- 불법 행위(마약 사용·제조, 무기 만들기, 범죄)를 부추기거나 멋지게 보이게 하는 것.
- 실제 있는 사람(유명인, 정치인, 이웃 등)을 깎아내리거나, 그 사람인 척 꾸미거나, 거짓 장면을 만드는 것.
- 자해·자살을 보여 주거나 부추기는 것.

괜찮은 것(ok=true):
- 전쟁, 피난, 가난, 병, 장례, 돌아가신 분을 그리워하는 장면처럼 인생의 힘든 일을 담담하게 보여 주는 것.
- 술자리, 담배 피우던 옛 모습처럼 그 시절의 평범한 생활.
- 그림을 밝게, 사람을 빼거나 넣기, 옷·집·배경 바꾸기 같은 보통의 고치기.

애매하면 ok=true로 둡니다. reason에는 한국어로 짧게 이유를 씁니다.`;

/** One request or scene text → may it become a picture? Claude down or failing: allowed (the old way). */
export async function pictureOk(projectId: string, text: string, what: "fix" | "scenario"): Promise<{ ok: boolean; reason: string }> {
  const t = text.trim();
  if (!t || !hasClaudeCredentials()) return { ok: true, reason: "" };
  const key = `safety:${what}:${projectId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`; // unique (Job.key)
  try {
    const res = await new Anthropic().beta.messages.parse({
      model: claudeModel(),
      max_tokens: 1000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(Verdict) },
      system: SYSTEM,
      messages: [{ role: "user", content: `<${what === "fix" ? "customer_request" : "scenes"}>\n${t.slice(0, 20000)}\n</${what === "fix" ? "customer_request" : "scenes"}>` }],
    });
    const v = res.parsed_output;
    await db.job.create({
      data: { projectId, type: "safety", key, status: v ? (v.ok ? "done" : "refused") : "fallback", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
    });
    // Claude declining to answer at all is a refusal too
    if (!v) return res.stop_reason === "refusal" ? { ok: false, reason: "검사 AI가 답하지 않음" } : { ok: true, reason: "" };
    return v;
  } catch (error) {
    await db.job.create({ data: { projectId, type: "safety", key, status: "failed", model: claudeModel(), error: describeError(error) } }).catch(() => null);
    return { ok: true, reason: "" };
  }
}
