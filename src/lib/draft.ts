import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { belongs, confirmedPlan, type SensitiveFlag } from "./check";
import { SCOPE_LABEL, type ScopeKey } from "./scope";

/**
 * Stage 5 (design v3 §3 ⑤): the writer turns what the customer told into a
 * document draft in the customer's own voice. Before anyone sees it, code
 * checks it (sources, quotes, photo usage, left-out stories, length). A draft
 * that fails is sent back to the writer with the reasons (at most 2 more
 * tries); if it still fails, it goes to Tim with the reasons.
 */

export const MAX_RETRIES = 2;
const MIN_CHARS = 80; // short stories make short drafts; padding is worse than brevity
const MAX_CHARS = 9000;

const DraftSchema = z.object({
  title: z.string(),
  sections: z.array(
    z.object({
      groupRef: z.string(),
      heading: z.string(),
      paragraphs: z.array(
        z.object({
          text: z.string(),
          sourceRefs: z.array(z.string()),
          showingRefs: z.array(z.string()),
        }),
      ),
    }),
  ),
});
type DraftOut = z.infer<typeof DraftSchema>;

const SYSTEM = `당신은 SayAndKeep의 작가입니다. 고객(주로 어르신)이 들려준 이야기를 영상 대본이나 책의 바탕이 될 글로 엮습니다. 고객은 이 초안을 휴대폰에서 큰 글씨로 읽고 승인하거나 고칠 곳을 말합니다.

가장 중요한 원칙
- 고객이 실제로 한 말과 확인해 준 답(sources)에 있는 것만 씁니다. 말하지 않은 사건, 인물, 감정, 날씨, 대화, 교훈을 지어내지 않습니다. 빈 곳은 채우지 말고 짧게 두는 편이 낫습니다.
- 고객의 말투와 표현을 살립니다. 1인칭("저는", "나는" — 고객이 쓴 쪽)으로, 고객이 이야기하듯 씁니다. 꾸밈말을 보태거나 문학적으로 부풀리지 않습니다.
- 고객의 말을 그대로 인용할 때만 큰따옴표(“ ”)를 씁니다. 따옴표 안의 글은 출처의 글자와 똑같아야 합니다. 그대로가 아니면 따옴표를 쓰지 않습니다.
- 분량을 채우려고 같은 말을 되풀이하거나 앞의 내용을 다시 요약하지 않습니다. 들려준 이야기가 짧으면 초안도 짧습니다.
- 서로 다르게 말한 사실이 있고 고객이 정하지 않았으면(unresolved), 그 부분은 단정하지 않고 피해서 씁니다 (예: 연도를 빼고 "그해 봄").

형식
- 기획서의 이야기 묶음(groups) 순서대로 섹션을 만듭니다. groupRef는 G1, G2 …, heading은 묶음 제목.
- 섹션마다 문단 1~6개. 문단은 2~5문장.
- 문단마다 sourceRefs에 근거가 된 T1, T2 …(들려준 이야기)와 F1 …(확인 답) 번호를 적습니다. 근거 없는 문단은 쓰지 않습니다.
- showingRefs에는 그 문단과 함께 보여 줄 사진 S1 … 를 적습니다. photos에 "사용 가능"으로 표시된 것만 씁니다.
- title은 고객이 고른 제목을 그대로 씁니다.
- 쉬운 말, 존댓말이 아닌 고객 본인의 말투. 외래어와 이모지를 쓰지 않습니다.`;

type Ref = { ref: string; id: string; text: string };

/** Everything the customer told, showed and decided — shared with the scenario writer. */
export async function gather(projectId: string) {
  const [plan, tellings, showings, scope, guide, followUps] = await Promise.all([
    confirmedPlan(projectId),
    db.telling.findMany({ where: { projectId, excluded: false }, orderBy: { createdAt: "asc" } }),
    db.showing.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    db.scopeItem.findMany({ where: { projectId } }),
    db.projectGuide.findUnique({ where: { projectId } }),
    db.followUp.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
  ]);
  // v9 (customer UI v9): no plan; one topic, the customer picks photos per scene (choosing one = permission, DEC-018).
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const v9 = project.flow === "v9";
  if (!plan && !v9) throw new Error("no confirmed plan");
  const share = scope.find((s) => s.key === "share");
  const isPublic = v9 || Boolean(share?.confirmed && share.value && /누구나|공개|유튜브|YouTube/i.test(share.value));
  const usable = (s: (typeof showings)[number]) => v9 || (isPublic ? s.publicOk === true : s.familyOk === true);

  const t: Ref[] = tellings.filter((x) => x.text && x.part !== "topic").map((x, i) => ({ ref: `T${i + 1}`, id: x.id, text: x.text! }));
  const answered = followUps.filter((f) => f.status === "answered" && f.answer && f.kind !== "usage");
  const f: Ref[] = answered.map((x, i) => ({ ref: `F${i + 1}`, id: x.id, text: `${x.text} → ${x.answer}` }));
  const unresolved = followUps.filter((x) => x.status === "exception" || x.status === "skipped").map((x) => x.text);
  const s: (Ref & { ok: boolean })[] = showings.map((x, i) => ({
    ref: `S${i + 1}`,
    id: x.id,
    ok: usable(x),
    text: `${x.mime.startsWith("image/") ? "사진" : x.mime.startsWith("video/") ? "영상" : "자료"} — ${x.note ?? "설명 없음"} — ${usable(x) ? "사용 가능" : "사용 안 함"}`,
  }));
  const kept = plan ? plan.items.filter((i) => !i.excluded) : [];
  const groups = !plan
    ? [{ ref: "G1", id: "topic", title: project.topic ?? "", summary: "", tellings: t.map((r) => r.ref), showings: s.map((r) => r.ref) }]
    : kept.map((item, i) => {
    const b = belongs(item);
    return {
      ref: `G${i + 1}`,
      id: item.id,
      title: item.title,
      summary: item.summary,
      tellings: t.filter((r) => b.telling(tellings.find((x) => x.id === r.id)!)).map((r) => r.ref),
      showings: s.filter((r) => b.showing(showings.find((x) => x.id === r.id)!)).map((r) => r.ref),
    };
  });
  const excludedTellings = await db.telling.findMany({ where: { projectId, excluded: true } });
  // Sensitive parts the customer asked to leave out (stage 4): the note for the writer, the words for the check.
  const flags = await db.event.findMany({ where: { projectId, type: "sensitive_flag" }, orderBy: { createdAt: "desc" } });
  const leaveOut = followUps
    .filter((x) => x.kind === "sensitive" && x.status === "answered" && x.answer === "빼 주세요")
    .map((x) => {
      const d = (flags.find((e) => (e.detail as SensitiveFlag | null)?.tellingId === x.tellingId)?.detail as SensitiveFlag | null) ?? {};
      return { note: d.note ?? x.text, words: (d.words ?? []).filter(Boolean) };
    });
  const planOrTopic = plan ?? ({ chosenTitle: project.topic, items: [] } as unknown as NonNullable<typeof plan>);
  return { plan: planOrTopic, t, f, s, groups, scope, guide, unresolved, isPublic, excludedTellings, leaveOut };
}
export type Material = Awaited<ReturnType<typeof gather>>;

export type CheckResult = { name: string; ok: boolean; detail: string };
type Para = { heading: string; text: string; sources: string[]; showingIds: string[] };

export const norm = (x: string) => x.replace(/[\s.,!?…·'"“”‘’]/g, "");

/** The five automatic checks (design v3 §3 ⑤). Code only, no cost. */
export function runChecks(
  paras: Para[],
  m: Pick<Material, "t" | "f" | "s" | "excludedTellings" | "leaveOut">,
): CheckResult[] {
  const validSources = new Set([...m.t.map((x) => x.id), ...m.f.map((x) => x.id)]);
  const excluded = new Set(m.excludedTellings.map((x) => x.id));
  const sourceText = [...m.t, ...m.f].map((x) => norm(x.text)).join("\n");
  const excludedText = m.excludedTellings.map((x) => norm(x.text ?? ""));
  const usableShowings = new Set(m.s.filter((x) => x.ok).map((x) => x.id));

  const noSource = paras.filter((p) => !p.sources.some((id) => validSources.has(id)));
  const quotes = paras.flatMap((p) => [...p.text.matchAll(/“([^”]{3,})”|"([^"]{3,})"/g)].map((q) => q[1] ?? q[2]));
  const badQuotes = quotes.filter((q) => !sourceText.includes(norm(q)));
  const badPhotos = paras.flatMap((p) => p.showingIds.filter((id) => !usableShowings.has(id)));
  const usedExcluded = paras.filter(
    (p) =>
      p.sources.some((id) => excluded.has(id)) ||
      excludedText.some((x) => x.length >= 12 && norm(p.text).includes(x.slice(0, 12))),
  );
  const banned = m.leaveOut.flatMap((x) => x.words).filter((w) => w.length >= 2);
  const usedBanned = banned.filter((w) => paras.some((p) => norm(p.text).includes(norm(w))));
  const total = paras.reduce((n, p) => n + p.text.length, 0);

  return [
    { name: "근거 표시", ok: noSource.length === 0, detail: noSource.length ? `근거가 없는 문단 ${noSource.length}개: “${noSource[0].text.slice(0, 40)}…”` : "모든 문단에 근거" },
    { name: "인용 일치", ok: badQuotes.length === 0, detail: badQuotes.length ? `고객이 한 말과 다른 인용: “${badQuotes[0]}”` : `인용 ${quotes.length}개 모두 일치` },
    { name: "사진 사용 범위", ok: badPhotos.length === 0, detail: badPhotos.length ? `쓰면 안 되는 사진 ${badPhotos.length}장이 들어감` : "범위 안" },
    {
      name: "뺀 이야기",
      ok: usedExcluded.length === 0 && usedBanned.length === 0,
      detail: usedBanned.length
        ? `고객이 빼 달라고 한 내용이 들어감: “${usedBanned[0]}”`
        : usedExcluded.length
          ? `고객이 빼 달라고 한 이야기가 들어감: “${usedExcluded[0].text.slice(0, 40)}…”`
          : "들어가지 않음",
    },
    { name: "길이", ok: total >= MIN_CHARS && total <= MAX_CHARS, detail: `${total}자 (기준 ${MIN_CHARS}~${MAX_CHARS})` },
  ];
}

async function callWriter(projectId: string, m: Material, key: string, retryReasons: string[], timNote?: string) {
  const scopeText = m.scope
    .filter((s) => s.confirmed && s.value)
    .map((s) => `- ${SCOPE_LABEL[s.key as ScopeKey] ?? s.key}: ${s.value}`)
    .join("\n");
  const content = [
    `<chosen_title>${m.plan.chosenTitle ?? ""}</chosen_title>`,
    `<scope>\n${scopeText}\n</scope>`,
    `<groups>\n${m.groups
      .map((g) => `[${g.ref}] ${g.title} — ${g.summary}\n  이야기: ${g.tellings.join(", ") || "없음"} / 사진: ${g.showings.join(", ") || "없음"}`)
      .join("\n")}\n</groups>`,
    `<sources>\n${[...m.t, ...m.f].map((x) => `[${x.ref}] ${x.text}`).join("\n\n")}\n</sources>`,
    m.s.length ? `<photos>\n${m.s.map((x) => `[${x.ref}] ${x.text}`).join("\n")}\n</photos>` : "",
    m.leaveOut.length
      ? `<leave_out>\n고객이 빼 달라고 한 내용입니다. 이 부분은 어떤 형태로도 쓰지 말고 넌지시 비추지도 마세요. 하지만 같은 이야기의 나머지(다른 사람이 한 일, 그때 있었던 다른 일)는 그대로 살려 씁니다. 이것 때문에 묶음 전체를 빼지 않습니다.\n${m.leaveOut.map((x) => `- ${x.note}`).join("\n")}\n</leave_out>`
      : "",
    m.unresolved.length ? `<unresolved>\n${m.unresolved.map((x) => `- ${x}`).join("\n")}\n</unresolved>` : "",
    m.guide?.tone ? `<tone>\n${m.guide.tone}\n</tone>` : "",
    timNote ? `<tim_note>\n${timNote}\n</tim_note>` : "",
    retryReasons.length
      ? `<previous_attempt_failed>\n지난 초안이 자동 검사를 통과하지 못했습니다. 아래를 고쳐서 다시 써 주세요.\n${retryReasons.map((r) => `- ${r}`).join("\n")}\n</previous_attempt_failed>`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  try {
    const res = await new Anthropic().beta.messages
      .stream({
        model: claudeModel(),
        max_tokens: 32000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "high", format: betaZodOutputFormat(DraftSchema) },
        system: SYSTEM,
        messages: [{ role: "user", content }],
      })
      .finalMessage();
    const parsed = res.parsed_output;
    const ok = res.stop_reason !== "refusal" && Boolean(parsed?.sections.length);
    await db.job.create({
      data: {
        projectId,
        type: "draft",
        key,
        status: ok ? "done" : "fallback",
        model: res.model,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
        error: ok ? null : `stop_reason=${res.stop_reason}`,
      },
    });
    return ok ? parsed : null;
  } catch (error) {
    await db.job.create({
      data: { projectId, type: "draft", key, status: "failed", model: claudeModel(), error: describeError(error) },
    });
    return null;
  }
}

function toParas(out: DraftOut, m: Material): Para[] {
  const src = new Map([...m.t, ...m.f].map((x) => [x.ref, x.id]));
  const pic = new Map(m.s.map((x) => [x.ref, x.id]));
  const groupTitle = new Map(m.groups.map((g) => [g.ref, g.title]));
  return out.sections.flatMap((sec) =>
    sec.paragraphs
      .filter((p) => p.text.trim())
      .map((p, i) => ({
        heading: i === 0 ? sec.heading || groupTitle.get(sec.groupRef) || "" : "",
        text: p.text.trim(),
        sources: p.sourceRefs.map((r) => src.get(r)).filter(Boolean) as string[],
        showingIds: p.showingRefs.map((r) => pic.get(r)).filter(Boolean) as string[],
      })),
  );
}

/** Who sees a finished draft first. */
async function routeDraft(projectId: string, draftId: string, checksOk: boolean) {
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const toTim = project.gateDraft || !checksOk;
  await db.$transaction([
    db.draft.updateMany({
      where: { projectId, id: { not: draftId }, status: { in: ["tim_review", "customer_review"] } },
      data: { status: "superseded" },
    }),
    db.draft.update({ where: { id: draftId }, data: { status: toTim ? "tim_review" : "customer_review" } }),
    db.project.update({
      where: { id: projectId },
      data: { stage: 5, status: toTim ? "draft_tim_review" : "draft_customer_review" },
    }),
    db.event.create({ data: { projectId, type: "draft_ready", detail: { draftId, checksOk, to: toTim ? "tim" : "customer" } } }),
  ]);
}

/** Write a new draft version. Runs in the background. Never throws. */
export async function generateDraft(projectId: string, opts: { timNote?: string } = {}) {
  const last = await db.draft.findFirst({ where: { projectId }, orderBy: { version: "desc" } });
  const draft = await db.draft.create({
    data: { projectId, version: (last?.version ?? 0) + 1, status: "generating", createdBy: "ai", checks: [], timNote: opts.timNote },
  });
  await db.project.update({ where: { id: projectId }, data: { stage: 5, status: "draft_generating" } });
  try {
    const m = await gather(projectId);
    if (!hasClaudeCredentials()) throw new Error("Claude 키가 없어 초안을 쓸 수 없습니다.");
    let paras: Para[] = [];
    let checks: CheckResult[] = [];
    let title = m.plan.chosenTitle ?? "";
    let reasons: string[] = [];
    let attempts = 0;
    for (; attempts <= MAX_RETRIES; attempts++) {
      const out = await callWriter(projectId, m, `draft:${draft.id}:${attempts}`, reasons, opts.timNote);
      if (!out) continue;
      paras = toParas(out, m);
      title = out.title || title;
      checks = runChecks(paras, m);
      reasons = checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);
      if (!reasons.length) break;
    }
    if (!paras.length) throw new Error("작가가 초안을 쓰지 못했습니다.");
    await db.draft.update({
      where: { id: draft.id },
      data: {
        title,
        attempts: Math.min(attempts + 1, MAX_RETRIES + 1),
        checks,
        paragraphs: {
          create: paras.map((p, order) => ({ order, heading: p.heading, text: p.text, sources: p.sources, showingIds: p.showingIds })),
        },
      },
    });
    await routeDraft(projectId, draft.id, checks.every((c) => c.ok));
  } catch (error) {
    await db.draft.update({ where: { id: draft.id }, data: { status: "failed", checks: [{ name: "작성", ok: false, detail: describeError(error) }] } });
    await db.project.update({ where: { id: projectId }, data: { stage: 5, status: "draft_failed" } });
    await db.event.create({ data: { projectId, type: "draft_failed", detail: { error: describeError(error) } } });
  }
}

/** The draft in play (not superseded/failed). */
export async function currentDraft(projectId: string) {
  return db.draft.findFirst({
    where: { projectId, status: { notIn: ["superseded", "failed"] } },
    orderBy: { version: "desc" },
    include: { paragraphs: { orderBy: { order: "asc" } }, comments: { orderBy: { createdAt: "asc" } } },
  });
}

// ---------------------------------------------------------------------------
// Stage 6 revisions (design v3 §3 ⑥): sort each comment, rewrite only the
// paragraphs whose wording the customer asked to change. New stories and a
// change of direction go to Tim, who decides whether to reopen stage 3 or 2.
// ---------------------------------------------------------------------------

const ReviseSchema = z.object({
  items: z.array(
    z.object({
      commentRef: z.string(),
      kind: z.enum(["wording", "new_story", "direction"]),
      paragraphRef: z.string().nullable(),
      newText: z.string().nullable(),
      sourceRefs: z.array(z.string()),
    }),
  ),
});

const REVISE_SYSTEM = `당신은 SayAndKeep의 수정 담당입니다. 고객이 초안을 읽고 남긴 의견을 하나씩 분류하고, 문장 수정이면 그 문단만 다시 씁니다.

kind
- wording: 표현, 사실 한두 개, 빼거나 덧붙일 말처럼 그 문단 안에서 고칠 수 있는 것. 고객이 의견에서 새로 알려 준 사실(이름, 연도 등)은 그대로 반영해도 됩니다.
- new_story: 초안에 없는 새 이야기나 새 사진을 넣고 싶다는 것 (더 들어야 쓸 수 있음).
- direction: 주제, 보는 사람, 전체 구성이나 형태를 바꾸고 싶다는 것.

wording일 때
- paragraphRef는 고칠 문단 번호(P1 …). 의견이 특정 문단에 달려 있으면 그 문단입니다.
- newText는 고친 문단 전체. 의견이 요청한 곳만 고치고 나머지 문장은 그대로 둡니다. 원칙은 처음 쓸 때와 같습니다: 고객이 한 말(sources)과 이번 의견에 있는 것만 쓰고, 지어내지 않고, 고객의 말투를 살립니다. 큰따옴표 인용은 글자가 똑같을 때만.
- sourceRefs는 그 문단의 근거 번호(T…, F…). 의견에서 새로 알려 준 사실이면 그 의견 번호(C…)도 넣습니다.
new_story, direction일 때 paragraphRef는 관련 문단이나 null, newText는 null.`;

export async function reviseDraft(projectId: string, draftId: string) {
  const draft = await db.draft.findUniqueOrThrow({
    where: { id: draftId },
    include: { paragraphs: { orderBy: { order: "asc" } }, comments: { where: { status: "new" } } },
  });
  const comments = draft.comments;
  const toTim = async (ids: string[], why: string) => {
    if (!ids.length) return;
    await db.draftComment.updateMany({ where: { id: { in: ids } }, data: { status: "to_tim" } });
    await db.event.create({ data: { projectId, type: "revision_to_tim", detail: { why, count: ids.length } } });
  };

  try {
    if (!hasClaudeCredentials()) throw new Error("no credentials");
    const m = await gather(projectId);
    const pRefs = draft.paragraphs.map((p, i) => ({ ref: `P${i + 1}`, p }));
    const cRefs = comments.map((c, i) => ({ ref: `C${i + 1}`, c }));
    const content = [
      `<sources>\n${[...m.t, ...m.f].map((x) => `[${x.ref}] ${x.text}`).join("\n\n")}\n</sources>`,
      `<draft>\n${pRefs.map(({ ref, p }) => `[${ref}]${p.heading ? ` (${p.heading})` : ""} ${p.text}`).join("\n\n")}\n</draft>`,
      `<comments>\n${cRefs
        .map(({ ref, c }) => `[${ref}] ${c.paragraphId ? `문단 ${pRefs.find((x) => x.p.id === c.paragraphId)?.ref ?? "?"}에 대해: ` : "전체에 대해: "}${c.text}`)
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
        type: "revise",
        key: `revise:${draftId}:${Date.now()}`,
        status: res.parsed_output ? "done" : "fallback",
        model: res.model,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
      },
    });
    const items = res.parsed_output?.items ?? [];
    const src = new Map([...m.t, ...m.f].map((x) => [x.ref, x.id]));
    const cMap = new Map(cRefs.map((x) => [x.ref, x.c]));
    const pMap = new Map(pRefs.map((x) => [x.ref, x.p]));

    const rewrites = new Map<string, { text: string; sources: string[] }>();
    const applied: string[] = [];
    const tim: string[] = [];
    for (const it of items) {
      const c = cMap.get(it.commentRef);
      if (!c) continue;
      await db.draftComment.update({ where: { id: c.id }, data: { kind: it.kind } });
      const p = it.paragraphRef ? pMap.get(it.paragraphRef) : undefined;
      if (it.kind === "wording" && p && it.newText?.trim()) {
        const sources = it.sourceRefs.flatMap((r) => (r.startsWith("C") ? [`comment:${cMap.get(r)?.id ?? c.id}`] : [src.get(r) ?? ""])).filter(Boolean);
        rewrites.set(p.id, { text: it.newText.trim(), sources: sources.length ? sources : (p.sources as string[]) });
        applied.push(c.id);
      } else {
        tim.push(c.id);
      }
    }
    // Comments the AI did not sort also go to Tim.
    for (const c of comments) if (!applied.includes(c.id) && !tim.includes(c.id)) tim.push(c.id);

    if (rewrites.size) {
      const paras: Para[] = draft.paragraphs.map((p) => {
        const r = rewrites.get(p.id);
        return { heading: p.heading, text: r?.text ?? p.text, sources: r?.sources ?? (p.sources as string[]), showingIds: p.showingIds as string[] };
      });
      // Customer comments count as a source for what they newly told.
      const commentSources = comments.map((c) => ({ ref: "", id: `comment:${c.id}`, text: c.text }));
      const checks = runChecks(paras, { ...m, f: [...m.f, ...commentSources] });
      const next = await db.draft.create({
        data: {
          projectId,
          version: (await db.draft.count({ where: { projectId } })) + 1,
          status: "generating",
          createdBy: "ai",
          title: draft.title,
          attempts: 1,
          checks,
          paragraphs: {
            create: draft.paragraphs.map((p, order) => {
              const r = rewrites.get(p.id);
              return {
                order,
                heading: p.heading,
                text: r?.text ?? p.text,
                sources: r?.sources ?? (p.sources as string[]),
                showingIds: p.showingIds as string[],
                changed: Boolean(r),
              };
            }),
          },
        },
      });
      await db.draftComment.updateMany({ where: { id: { in: applied } }, data: { status: "applied" } });
      await db.draft.update({ where: { id: draftId }, data: { status: "superseded" } });
      await toTim(tim, "new_story_or_direction");
      if (tim.length) {
        await db.draft.update({ where: { id: next.id }, data: { status: "tim_review" } });
        await db.project.update({ where: { id: projectId }, data: { stage: 5, status: "revision_tim" } });
      } else {
        await routeDraft(projectId, next.id, checks.every((c) => c.ok));
      }
    } else {
      await toTim(tim, "nothing_to_rewrite");
      await db.draft.update({ where: { id: draftId }, data: { status: "tim_review" } });
      await db.project.update({ where: { id: projectId }, data: { stage: 5, status: "revision_tim" } });
    }
  } catch (error) {
    await toTim(comments.map((c) => c.id), describeError(error));
    await db.draft.update({ where: { id: draftId }, data: { status: "tim_review" } });
    await db.project.update({ where: { id: projectId }, data: { stage: 5, status: "revision_tim" } });
  }
}

/** Run the automatic checks again (after Tim edits a paragraph). */
export async function recheckDraft(projectId: string, draftId: string) {
  const m = await gather(projectId);
  const draft = await db.draft.findUniqueOrThrow({
    where: { id: draftId },
    include: { paragraphs: { orderBy: { order: "asc" } }, comments: true },
  });
  const commentSources = draft.comments.map((c) => ({ ref: "", id: `comment:${c.id}`, text: c.text }));
  const checks = runChecks(
    draft.paragraphs.map((p) => ({ heading: p.heading, text: p.text, sources: p.sources as string[], showingIds: p.showingIds as string[] })),
    { ...m, f: [...m.f, ...commentSources] },
  );
  await db.draft.update({ where: { id: draftId }, data: { checks } });
  return checks;
}
