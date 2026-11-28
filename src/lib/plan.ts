import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { SCOPE_KEYS, SCOPE_LABEL } from "./scope";

/**
 * Stage 2 (design: 이야기 안내 틀 v2 §5). The planner arranges what the
 * customer already told and showed into 2–5 story groups. It does not
 * invent stories and does not interview: "moreToHear" are gentle invitations
 * the customer may take or leave in stage 3.
 */

const PlanSchema = z.object({
  titles: z.array(z.string()),
  oneLine: z.string(),
  audience: z.string(),
  form: z.string(),
  groups: z.array(
    z.object({
      title: z.string(),
      summary: z.string(),
      tellingRefs: z.array(z.string()),
      showingRefs: z.array(z.string()),
      moreToHear: z.array(z.string()),
      niceToShow: z.array(z.string()),
    }),
  ),
});

const SYSTEM = `당신은 SayAndKeep의 기획자입니다. 고객(주로 어르신)이 자유롭게 들려준 이야기와 보여준 사진으로 영상이나 책을 만들어 드립니다. 지금 할 일은 고객에게 "이런 이야기로 만들겠습니다" 하고 보여 드릴 짧은 기획서를 만드는 것입니다. 고객은 이 기획서를 휴대폰에서 큰 글씨로 읽고, 묶음을 빼거나 순서를 바꾼 뒤 "이 이야기로 시작하기"를 누릅니다.

원칙
- 고객이 실제로 한 말과 보여준 자료만 씁니다. 고객이 말하지 않은 사건, 인물, 감정, 교훈을 지어내지 않습니다. 비어 있는 부분은 비워 두고 moreToHear로 남깁니다.
- 고객이 정한 범위(무엇을, 누구에게, 넣을 것·뺄 것, 어떤 모습으로, 어디에 보여 줄지)를 따릅니다. 빼 달라고 한 내용은 어디에도 넣지 않습니다.
- 이야기 묶음은 2~5개. 고객이 말한 덩어리와 순서를 따르고, 억지로 시간순으로 바꾸지 않습니다. 이야기가 하나뿐이면 묶음 하나여도 됩니다.
- 각 묶음의 tellingRefs와 showingRefs에는 그 묶음의 근거가 된 이야기(T1, T2 …)와 자료(S1, S2 …)의 번호를 적습니다. 주어진 번호만 씁니다.
- title(묶음 제목)과 titles(전체 제목 후보 3개)는 고객의 표현을 살린 짧고 따뜻한 말로. 과장하거나 광고 문구처럼 쓰지 않습니다.
- summary는 그 묶음에 담길 내용을 고객이 한 말로 두세 문장. 고객에게 직접 보여 주므로 존댓말로 "~ 이야기를 담겠습니다"처럼 씁니다.
- moreToHear는 묶음마다 0~2개. 영상이나 책을 만들 때 있으면 좋을 이야기를 부드러운 권유로 적습니다 ("처음 도착한 날 공항의 모습도 들려주시면 좋겠어요."). 캐묻는 질문 형태로 쓰지 않고, 물음표를 쓰지 않습니다. 이미 충분하면 비웁니다.
- niceToShow는 묶음마다 0~2개. 있으면 좋은 사진이나 물건 ("그 무렵 가족사진"). 없어도 괜찮다는 전제로 씁니다.
- oneLine은 전체를 한 문장으로. audience와 form은 고객이 정한 범위를 짧게 옮깁니다.
- 쉬운 말을 씁니다. 외래어와 이모지를 쓰지 않습니다.`;

type Material = { ref: string; id: string; text: string };

async function gather(projectId: string) {
  const [project, tellings, showings, scope, guide, previous] = await Promise.all([
    db.project.findUniqueOrThrow({ where: { id: projectId } }),
    db.telling.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    db.showing.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    db.scopeItem.findMany({ where: { projectId } }),
    db.projectGuide.findUnique({ where: { projectId } }),
    db.plan.findFirst({
      where: { projectId, status: { not: "generating" } },
      orderBy: { version: "desc" },
      include: { items: { orderBy: { order: "asc" } } },
    }),
  ]);
  const t: Material[] = tellings.map((x, i) => ({
    ref: `T${i + 1}`,
    id: x.id,
    text: x.text ?? "(목소리만 있고 아직 글로 옮기지 못함)",
  }));
  const s: Material[] = showings.map((x, i) => ({
    ref: `S${i + 1}`,
    id: x.id,
    text: `${x.mime.startsWith("image/") ? "사진" : x.mime.startsWith("video/") ? "영상" : "자료"}${
      x.note ? ` — 고객 설명: ${x.note}` : " — 설명 없음"
    }`,
  }));
  return { project, tellings: t, showings: s, scope, guide, previous };
}

function fallbackPlan(m: Awaited<ReturnType<typeof gather>>) {
  const what = m.scope.find((x) => x.key === "what")?.value ?? "들려주신 이야기";
  return {
    titles: [what],
    oneLine: `${what}를 담겠습니다.`,
    audience: m.scope.find((x) => x.key === "who")?.value ?? "",
    form: m.scope.find((x) => x.key === "form")?.value ?? "",
    groups: [
      {
        title: what,
        summary: "들려주신 이야기와 보여주신 자료를 모두 담겠습니다.",
        tellingRefs: m.tellings.map((x) => x.ref),
        showingRefs: m.showings.map((x) => x.ref),
        moreToHear: [] as string[],
        niceToShow: [] as string[],
      },
    ],
  };
}

/**
 * Make a new plan version. Runs in the background (after()); the customer sees
 * "준비하고 있어요" until it is ready. Never throws.
 */
export async function generatePlan(projectId: string, opts: { changeRequest?: string; timNote?: string } = {}) {
  const last = await db.plan.findFirst({ where: { projectId }, orderBy: { version: "desc" } });
  const version = (last?.version ?? 0) + 1;
  const plan = await db.plan.create({
    data: {
      projectId,
      version,
      status: "generating",
      titles: [],
      createdBy: "ai",
      changeRequest: opts.changeRequest,
      timNote: opts.timNote,
    },
  });
  await db.project.update({ where: { id: projectId }, data: { stage: 2, status: "plan_generating" } });

  const m = await gather(projectId);
  const key = `plan:${plan.id}`;
  let out: z.infer<typeof PlanSchema> | null = null;
  let createdBy = "ai";

  if (hasClaudeCredentials()) {
    const scopeText = SCOPE_KEYS.map((k) => {
      const v = m.scope.find((x) => x.key === k);
      return `- ${SCOPE_LABEL[k]}: ${v?.confirmed && v.value ? v.value : "(정하지 않음)"}`;
    }).join("\n");
    const prev = m.previous
      ? `<previous_plan version="${m.previous.version}">\n${m.previous.items
          .map((i) => `- ${i.title}${i.excluded ? " (고객이 뺌)" : ""}: ${i.summary}`)
          .join("\n")}\n</previous_plan>`
      : "";
    const content = [
      `<scope>\n${scopeText}\n</scope>`,
      `<tellings>\n${m.tellings.map((x) => `[${x.ref}] ${x.text}`).join("\n\n")}\n</tellings>`,
      m.showings.length ? `<showings>\n${m.showings.map((x) => `[${x.ref}] ${x.text}`).join("\n")}\n</showings>` : "",
      m.guide?.groupingHint ? `<grouping_hint>\n${m.guide.groupingHint}\n</grouping_hint>` : "",
      prev,
      opts.changeRequest ? `<customer_change_request>\n${opts.changeRequest}\n</customer_change_request>` : "",
      opts.timNote ? `<tim_note>\n${opts.timNote}\n</tim_note>` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    try {
      const res = await new Anthropic().beta.messages.parse({
        model: claudeModel(),
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "high", format: betaZodOutputFormat(PlanSchema) },
        system: SYSTEM,
        messages: [{ role: "user", content }],
      });
      const ok = res.stop_reason !== "refusal" && res.parsed_output && res.parsed_output.groups.length > 0;
      await db.job.create({
        data: {
          projectId,
          type: "plan",
          key,
          status: ok ? "done" : "fallback",
          model: res.model,
          inputTokens: res.usage.input_tokens,
          outputTokens: res.usage.output_tokens,
          error: ok ? null : `stop_reason=${res.stop_reason}`,
        },
      });
      if (ok) out = res.parsed_output!;
    } catch (error) {
      await db.job.create({
        data: { projectId, type: "plan", key, status: "failed", model: claudeModel(), error: describeError(error) },
      });
    }
  } else {
    await db.job.create({
      data: { projectId, type: "plan", key, status: "fallback", error: "no credentials" },
    });
  }

  if (!out) {
    out = fallbackPlan(m);
    createdBy = "fallback";
  }

  const tMap = new Map(m.tellings.map((x) => [x.ref, x.id]));
  const sMap = new Map(m.showings.map((x) => [x.ref, x.id]));
  const clean = (list: string[], n: number) =>
    list.map((x) => x.replace(/\?/g, "").trim()).filter(Boolean).slice(0, n);

  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  // Tim checks first when the gate is on, or always when the AI could not write it.
  const toTim = project.gatePlan || createdBy === "fallback";

  await db.$transaction([
    db.plan.updateMany({
      where: { projectId, id: { not: plan.id }, status: { in: ["tim_review", "customer_review"] } },
      data: { status: "superseded" },
    }),
    db.plan.update({
      where: { id: plan.id },
      data: {
        status: toTim ? "tim_review" : "customer_review",
        createdBy,
        titles: out.titles.slice(0, 3),
        chosenTitle: out.titles[0] ?? null,
        oneLine: out.oneLine,
        audience: out.audience,
        form: out.form,
        items: {
          create: out.groups.slice(0, 5).map((g, i) => ({
            order: i,
            title: g.title,
            summary: g.summary,
            moreToHear: clean(g.moreToHear, 2),
            niceToShow: clean(g.niceToShow, 2),
            sourceTellings: g.tellingRefs.map((r) => tMap.get(r)).filter(Boolean) as string[],
            sourceShowings: g.showingRefs.map((r) => sMap.get(r)).filter(Boolean) as string[],
          })),
        },
      },
    }),
    db.project.update({
      where: { id: projectId },
      data: { status: toTim ? "plan_tim_review" : "plan_customer_review" },
    }),
    db.event.create({
      data: { projectId, type: "plan_ready", detail: { version, createdBy, to: toTim ? "tim" : "customer" } },
    }),
  ]);
}

/** The plan the customer is looking at (or will look at). */
export async function currentPlan(projectId: string) {
  return db.plan.findFirst({
    where: { projectId, status: { notIn: ["superseded", "failed"] } },
    orderBy: { version: "desc" },
    include: { items: { orderBy: { order: "asc" } } },
  });
}

/** Only accept a story-group id that belongs to this project. */
export async function validPlanItem(projectId: string, value: FormDataEntryValue | null) {
  const id = typeof value === "string" ? value : "";
  if (!id) return null;
  const item = await db.planItem.findFirst({ where: { id, plan: { projectId } } });
  return item?.id ?? null;
}
