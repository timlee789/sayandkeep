import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { SCOPE_KEYS, type ScopeKey } from "./scope";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";

/**
 * The guide is a listener, not an interviewer (DEC-006).
 * It gives a short acknowledgement and notes which scope items the customer
 * has ALREADY said. It never asks questions here: the one scope question per
 * turn is chosen by code (nextScopeAsk) from the project's guide wording.
 */

const HeardSchema = z.object({
  ack: z.string(),
  heard: z.object({
    what: z.string().nullable(),
    who: z.string().nullable(),
    range: z.string().nullable(),
    form: z.string().nullable(),
    share: z.string().nullable(),
  }),
  sensitive: z.boolean(),
  sensitiveNote: z.string().nullable(),
  sensitiveWords: z.array(z.string()),
});
export type Heard = z.infer<typeof HeardSchema>;

const SYSTEM = `당신은 SayAndKeep의 "듣는 사람"입니다. 고객(주로 어르신)이 남기고 싶은 이야기를 자유롭게 들려주고, 우리는 그것을 영상이나 책으로 만들어 드립니다. 이것은 인터뷰가 아닙니다. 고객이 주인공이고, 당신은 잘 들었다는 것을 알려 주는 역할만 합니다.

방금 고객이 들려준 이야기를 읽고 두 가지를 돌려주세요.

1. ack — 고객에게 보여 줄 받아 주는 말.
- 존댓말로 한두 문장. 방금 들은 내용의 핵심을 고객의 표현을 살려 짧게 되돌려 줍니다. (예: "가게를 처음 여신 날 이야기군요. 새벽부터 줄을 서 주신 손님들이 지금도 기억나시는군요.")
- 질문을 하지 않습니다. 물음표로 끝내지 않습니다. 범위에 대한 질문은 사이트가 따로, 한 번에 하나만 보여 줍니다.
- 평가하거나 조언하거나 이야기를 고치지 않습니다. 고객이 말하지 않은 내용을 덧붙이지 않습니다.
- 어려운 말, 외래어, 이모지를 쓰지 않습니다.

2. heard — 고객이 지금까지 한 말에서 이미 분명히 밝힌 범위 항목만 적습니다. 고객의 표현을 살려 짧은 구절로 적고, 말하지 않았거나 짐작해야 하는 항목은 null로 둡니다. 짐작으로 채우는 것보다 비워 두는 편이 낫습니다. 나중에 고객에게 "이렇게 들었어요, 맞나요?" 하고 그대로 보여 주기 때문입니다.
- what: 무엇에 대한 이야기인가
- who: 누구에게 보여 주고 싶은가
- range: 꼭 넣고 싶은 것, 빼고 싶은 것, 어느 시기까지인가
- form: 영상, 책 등 어떤 모습으로 남기고 싶은가
- share: 가족만 볼지, 누구나 봐도 되는지

3. sensitive — 방금 이야기에 건강, 돈, 다른 사람의 비밀처럼 영상이나 책에 넣을지 본인에게 꼭 확인해야 할 내용이 있으면 true.
- sensitiveNote: 그 부분만 짧게, 고객에게 그대로 보여 줄 말로 (예: "허리 디스크로 한 달 누워 계셨던 일"). 없으면 null.
- sensitiveWords: 그 부분을 알아볼 수 있는 고객의 낱말 1~3개 (예: ["허리 디스크"]). 빼 달라고 하시면 초안에 이 낱말이 없는지 검사합니다. 없으면 빈 목록.`;

const FALLBACK_ACK = "잘 들었습니다. 들려주신 이야기는 그대로 저장해 두었어요.";

function emptyHeard(ack = FALLBACK_ACK): Heard {
  return {
    ack,
    heard: { what: null, who: null, range: null, form: null, share: null },
    sensitive: false,
    sensitiveNote: null,
    sensitiveWords: [],
  };
}


/** Listen to the newest telling. Always returns something; AI failure never blocks the customer. */
export async function listen(projectId: string, tellingId: string): Promise<Heard> {
  const key = `listen:${tellingId}`;
  if (!hasClaudeCredentials()) {
    await db.job.upsert({
      where: { key },
      create: { projectId, type: "listen", key, status: "fallback", error: "no credentials" },
      update: {},
    });
    return emptyHeard();
  }

  const tellings = await db.telling.findMany({
    where: { projectId, text: { not: null } },
    orderBy: { createdAt: "asc" },
  });
  const scope = await db.scopeItem.findMany({ where: { projectId } });
  const known = scope
    .filter((s) => s.confirmed && s.value)
    .map((s) => `- ${s.key}: ${s.value}`)
    .join("\n");

  const earlier = tellings.filter((t) => t.id !== tellingId);
  const latest = tellings.find((t) => t.id === tellingId);
  const content = [
    earlier.length
      ? `<earlier_tellings>\n${earlier.map((t) => t.text).join("\n\n---\n\n")}\n</earlier_tellings>`
      : "",
    known ? `<already_confirmed_scope>\n${known}\n</already_confirmed_scope>` : "",
    `<latest_telling>\n${latest?.text ?? ""}\n</latest_telling>`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const model = claudeModel();
  try {
    const client = new Anthropic();
    const res = await client.beta.messages.parse({
      model,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(HeardSchema) },
      system: SYSTEM,
      messages: [{ role: "user", content }],
    });
    const status = res.stop_reason === "refusal" || !res.parsed_output ? "fallback" : "done";
    await db.job.upsert({
      where: { key },
      create: {
        projectId,
        type: "listen",
        key,
        status,
        model: res.model,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
        error: status === "fallback" ? `stop_reason=${res.stop_reason}` : null,
      },
      update: {},
    });
    if (status === "fallback") return emptyHeard();
    const out = res.parsed_output!;
    // Enforce the "no questions in the ack" rule in code as well.
    const ack = out.ack.includes("?") ? FALLBACK_ACK : out.ack.trim();
    return { ...out, ack };
  } catch (error) {
    const message = describeError(error);
    await db.job.upsert({
      where: { key },
      create: { projectId, type: "listen", key, status: "failed", model, error: message },
      update: {},
    });
    return emptyHeard();
  }
}

/** Which single scope item (if any) to bring up next. Code decides, not the model. */
export async function nextScopeKey(projectId: string): Promise<ScopeKey | null> {
  const open = await db.guideMessage.findFirst({
    where: { projectId, kind: "scope_ask", answeredAt: null },
  });
  if (open) return null; // one at a time
  const items = await db.scopeItem.findMany({ where: { projectId } });
  for (const key of SCOPE_KEYS) {
    const item = items.find((i) => i.key === key);
    if (!item || (!item.confirmed && !item.deferred)) return key;
  }
  return null;
}
