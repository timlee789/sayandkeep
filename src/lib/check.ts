import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { loadFile } from "./storage";
import { generateDraft } from "./draft";
import { DEFAULT_SCOPE_PROMPTS, SCOPE_CHOICES, SCOPE_LABEL, type ScopeKey, type ScopePrompts } from "./scope";

/**
 * Stage 4 (design v3 §3 ④, 이야기 안내 틀 v2 §5): before writing, find only
 * what would block making the video or book.
 *
 * - Rules are checked by code (free): scope not settled, photos without a
 *   usage answer, sensitive stories, groups with nothing in them, files that
 *   do not open, voices not yet in text.
 * - Judgement is left to Claude: facts that disagree (years, names), a story
 *   group that is too thin to make, a photo nobody can place.
 * - Code decides the order and asks at most 3 at a time. The same thing is
 *   asked at most twice; after that it goes to Tim's exception list.
 */

export const MAX_OPEN = 3;
export const MAX_ROUNDS = 3;
export const NOT_SURE = "잘 모르겠어요";
const UNSURE_VALUE = "아직 모르겠어요";
/** Scope items the writer cannot do without. "who" and "range" may stay open. */
const REQUIRED_SCOPE: ScopeKey[] = ["what", "form", "share"];
const ORDER = ["scope", "sensitive", "usage", "conflict", "thin", "photo_note"] as const;

type Candidate = {
  key: string;
  kind: (typeof ORDER)[number] | "file" | "stt";
  source: "code" | "ai";
  text: string;
  choices: string[];
  scopeKey?: string;
  planItemId?: string;
  showingIds?: string[];
  tellingId?: string;
  timOnly?: boolean; // goes straight to Tim's exception list
};

export type SensitiveFlag = { tellingId?: string; note?: string | null; words?: string[] };

const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);
const snippet = (t: string, n = 60) => (t.length > n ? `${t.slice(0, n).trim()}…` : t);

export async function confirmedPlan(projectId: string) {
  return db.plan.findFirst({
    where: { projectId, status: "confirmed" },
    orderBy: { version: "desc" },
    include: { items: { orderBy: { order: "asc" } } },
  });
}

/** A telling or showing belongs to a group if it was told for it, or the plan was built from it. */
export function belongs(item: { id: string; sourceTellings: unknown; sourceShowings: unknown }) {
  return {
    telling: (t: { id: string; planItemId: string | null }) =>
      t.planItemId === item.id || (t.planItemId === null && arr(item.sourceTellings).includes(t.id)),
    showing: (s: { id: string; planItemId: string | null }) =>
      s.planItemId === item.id || (s.planItemId === null && arr(item.sourceShowings).includes(s.id)),
  };
}

const IssueSchema = z.object({
  issues: z.array(
    z.object({
      kind: z.enum(["conflict", "thin", "photo_note"]),
      groupRef: z.string().nullable(),
      tellingRefs: z.array(z.string()),
      showingRef: z.string().nullable(),
      text: z.string(),
      choices: z.array(z.string()),
    }),
  ),
});

const SYSTEM = `당신은 SayAndKeep의 점검자입니다. 고객(주로 어르신)이 들려준 이야기와 보여준 사진으로 곧 영상이나 책의 초안을 씁니다. 쓰기 전에, 이대로는 만들 수 없게 막는 것만 찾아 고객에게 짧게 여쭙니다. 더 많은 이야기를 캐내는 단계가 아닙니다. 고객은 이미 충분히 들려주셨습니다.

찾을 것은 세 가지뿐입니다.
1. conflict — 같은 사실을 서로 다르게 말한 곳 (연도, 나이, 이름, 장소, 순서). 초안에 어느 쪽을 쓸지 정해야 할 때만. 표현이 조금 다른 정도는 충돌이 아닙니다.
2. thin — 묶음의 중심 이야기가 너무 짧아서 그 묶음을 만들 수 없을 때. 한두 문장이라도 장면이 있으면 괜찮습니다.
3. photo_note — 사진이 묶음의 중심인데 언제, 어디, 누구인지 알 수 없어서 설명을 쓸 수 없을 때.

규칙
- 정말 막히는 것만. 없으면 issues를 비워 둡니다. 비워 두는 것이 좋은 결과입니다.
- 많아도 3개. 가장 중요한 것부터.
- already_asked에 있는 것은 다시 묻지 않습니다. 답이 있으면 해결된 것으로 봅니다.
- text는 고객에게 그대로 보여 줍니다. 존댓말, 쉬운 말로 두 문장 이내, 질문은 하나만. 고객이 한 말을 짧게 인용해서 무엇에 대한 것인지 알 수 있게 합니다. (예: "가게를 여신 해를 1995년이라고도, 1996년이라고도 하셨어요. 어느 해가 맞을까요?")
- choices는 conflict일 때 고객이 말한 두 값을 그대로 넣습니다. 다른 경우에는 비웁니다 (고객이 직접 말하거나 적습니다).
- groupRef는 G1, G2 …, tellingRefs는 근거가 된 T1, T2 …, showingRef는 S1 … 처럼 주어진 번호만 씁니다.
- 외래어와 이모지를 쓰지 않습니다.`;

async function aiIssues(
  projectId: string,
  round: number,
  data: {
    groups: { ref: string; id: string; title: string; tellings: string[]; showings: string[] }[];
    tellings: { ref: string; id: string; text: string }[];
    showings: { ref: string; id: string; text: string }[];
    scopeText: string;
    asked: string;
  },
): Promise<Candidate[]> {
  if (!hasClaudeCredentials()) {
    await db.job.create({
      data: { projectId, type: "check", key: `check:${projectId}:${round}:${Date.now()}`, status: "fallback", error: "no credentials" },
    });
    return [];
  }
  const content = [
    `<scope>\n${data.scopeText}\n</scope>`,
    `<groups>\n${data.groups
      .map((g) => `[${g.ref}] ${g.title} — 이야기 ${g.tellings.join(", ") || "없음"} / 자료 ${g.showings.join(", ") || "없음"}`)
      .join("\n")}\n</groups>`,
    `<tellings>\n${data.tellings.map((t) => `[${t.ref}] ${t.text}`).join("\n\n")}\n</tellings>`,
    data.showings.length ? `<showings>\n${data.showings.map((s) => `[${s.ref}] ${s.text}`).join("\n")}\n</showings>` : "",
    data.asked ? `<already_asked>\n${data.asked}\n</already_asked>` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const key = `check:${projectId}:${round}:${Date.now()}`;
  try {
    const res = await new Anthropic().beta.messages.parse({
      model: claudeModel(),
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(IssueSchema) },
      system: SYSTEM,
      messages: [{ role: "user", content }],
    });
    const ok = res.stop_reason !== "refusal" && Boolean(res.parsed_output);
    await db.job.create({
      data: {
        projectId,
        type: "check",
        key,
        status: ok ? "done" : "fallback",
        model: res.model,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
        error: ok ? null : `stop_reason=${res.stop_reason}`,
      },
    });
    if (!ok) return [];
    const g = new Map(data.groups.map((x) => [x.ref, x.id]));
    const t = new Map(data.tellings.map((x) => [x.ref, x.id]));
    const s = new Map(data.showings.map((x) => [x.ref, x.id]));
    return res.parsed_output!.issues.slice(0, MAX_OPEN).flatMap((i): Candidate[] => {
      const planItemId = i.groupRef ? g.get(i.groupRef) : undefined;
      const showingId = i.showingRef ? s.get(i.showingRef) : undefined;
      const tellingIds = i.tellingRefs.map((r) => t.get(r)).filter(Boolean) as string[];
      const text = i.text.trim();
      if (!text) return [];
      const id =
        i.kind === "conflict"
          ? `conflict:${[...tellingIds].sort().join(",") || text.slice(0, 40)}`
          : i.kind === "thin"
            ? `thin:${planItemId ?? text.slice(0, 40)}`
            : `photo_note:${showingId ?? text.slice(0, 40)}`;
      if (i.kind === "photo_note" && !showingId) return [];
      return [
        {
          key: id,
          kind: i.kind,
          source: "ai",
          text,
          choices: i.kind === "conflict" ? i.choices.map((c) => c.trim()).filter(Boolean).slice(0, 3) : [],
          planItemId,
          showingIds: showingId ? [showingId] : [],
          tellingId: tellingIds[0],
        },
      ];
    });
  } catch (error) {
    await db.job.create({
      data: { projectId, type: "check", key, status: "failed", model: claudeModel(), error: describeError(error) },
    });
    return [];
  }
}

/**
 * Run one round of checking. Opens up to 3 follow-ups for the customer, or,
 * when nothing blocks, moves the project on to stage 5 (draft). Never throws.
 */
export async function runCheck(projectId: string) {
  try {
    await check(projectId);
  } catch (error) {
    await db.event.create({ data: { projectId, type: "check_failed", detail: { error: describeError(error) } } });
    await db.project.update({ where: { id: projectId }, data: { stage: 4, status: "check_failed" } });
  }
}

async function check(projectId: string) {
  const [plan, tellingsAll, showings, scope, guide, followUps, flags] = await Promise.all([
    confirmedPlan(projectId),
    db.telling.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    db.showing.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    db.scopeItem.findMany({ where: { projectId } }),
    db.projectGuide.findUnique({ where: { projectId } }),
    db.followUp.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    db.event.findMany({ where: { projectId, type: "sensitive_flag" }, orderBy: { createdAt: "asc" } }),
  ]);
  if (!plan) throw new Error("no confirmed plan");
  if (followUps.some((f) => f.status === "open")) return; // still waiting for the customer

  const round = Math.max(0, ...followUps.map((f) => f.round)) + 1;
  const tellings = tellingsAll.filter((t) => !t.excluded);
  const kept = plan.items.filter((i) => !i.excluded);
  const prompts: ScopePrompts = { ...DEFAULT_SCOPE_PROMPTS, ...((guide?.scopePrompts as ScopePrompts | null) ?? {}) };
  const share = scope.find((s) => s.key === "share");
  const isPublic = Boolean(share?.confirmed && share.value && /누구나|공개|유튜브|YouTube/i.test(share.value));

  const found: Candidate[] = [];

  // 1. Scope the writer cannot do without.
  for (const key of REQUIRED_SCOPE) {
    const item = scope.find((s) => s.key === key);
    if (item?.confirmed && item.value && item.value !== UNSURE_VALUE) continue;
    found.push({
      key: `scope:${key}`,
      kind: "scope",
      source: "code",
      text: item?.value && !item.confirmed ? prompts[key].confirm.replaceAll("{value}", item.value) : prompts[key].ask,
      choices: item?.value && !item.confirmed ? ["네, 맞아요"] : (SCOPE_CHOICES[key] ?? []).filter((c) => c !== UNSURE_VALUE),
      scopeKey: key,
    });
  }

  // 2. Parts the listener marked as sensitive (health, money, other people's secrets).
  //    Only that part is asked about, not the whole telling. Newest flag per telling wins.
  const seenFlag = new Set<string>();
  for (const e of [...flags].reverse()) {
    const d = (e.detail as SensitiveFlag | null) ?? {};
    const t = tellings.find((x) => x.id === d.tellingId);
    if (!t?.text || seenFlag.has(t.id)) continue;
    seenFlag.add(t.id);
    found.push({
      key: `sensitive:${t.id}`,
      kind: "sensitive",
      source: "code",
      text: d.note ? `“${d.note}” — 이 이야기도 넣어도 괜찮을까요?` : `“${snippet(t.text)}” — 이 이야기도 넣어도 괜찮을까요?`,
      choices: ["넣어도 돼요", "빼 주세요"],
      tellingId: t.id,
    });
  }

  // 3. Photos and videos without a usage answer: one request for all of them.
  const noUse = showings.filter((s) => s.familyOk === null);
  if (noUse.length) {
    found.push({
      key: "usage",
      kind: "usage",
      source: "code",
      text: isPublic
        ? "보여주신 사진과 영상을 어디까지 써도 될지 하나씩 알려 주세요."
        : "보여주신 사진과 영상을 넣어도 될지 하나씩 알려 주세요.",
      choices: [],
      showingIds: noUse.map((s) => s.id),
    });
  }

  // 4. Story groups with nothing in them.
  for (const item of kept) {
    const b = belongs(item);
    if (tellings.some(b.telling) || showings.some(b.showing)) continue;
    found.push({
      key: `thin:${item.id}`,
      kind: "thin",
      source: "code",
      text: `‘${item.title}’ 이야기는 아직 들은 것이 거의 없어요. 더 들려주시겠어요, 아니면 이번에는 뺄까요?`,
      choices: ["더 들려줄게요", "이번에는 뺄게요"],
      planItemId: item.id,
    });
  }

  // 5. Things only Tim can fix: files that do not open, voices not in text yet.
  for (const s of showings) {
    try {
      const data = await loadFile(s.filePath);
      if (data.length === 0) throw new Error("empty");
    } catch {
      found.push({ key: `file:${s.id}`, kind: "file", source: "code", text: `파일이 열리지 않음: ${s.originalName}`, choices: [], showingIds: [s.id], timOnly: true });
    }
  }
  for (const t of tellings) {
    if (t.kind === "voice" && !t.text) {
      found.push({ key: `stt:${t.id}`, kind: "stt", source: "code", text: "목소리를 아직 글로 옮기지 못함 (관리 화면에서 글로 옮기거나 직접 적기)", choices: [], tellingId: t.id, timOnly: true });
    }
  }

  // 6. Judgement: Claude, only on what is kept.
  const tRefs = tellings.map((t, i) => ({ ref: `T${i + 1}`, id: t.id, text: t.text ?? "(글로 옮기지 못함)" }));
  const sRefs = showings.map((s, i) => ({
    ref: `S${i + 1}`,
    id: s.id,
    text: `${s.mime.startsWith("image/") ? "사진" : s.mime.startsWith("video/") ? "영상" : "자료"} — ${s.note ? `고객 설명: ${s.note}` : "설명 없음"}`,
  }));
  const groups = kept.map((item, i) => {
    const b = belongs(item);
    return {
      ref: `G${i + 1}`,
      id: item.id,
      title: item.title,
      tellings: tRefs.filter((r) => b.telling(tellings.find((t) => t.id === r.id)!)).map((r) => r.ref),
      showings: sRefs.filter((r) => b.showing(showings.find((s) => s.id === r.id)!)).map((r) => r.ref),
    };
  });
  const asked = followUps
    .filter((f) => f.source !== "code" || f.kind === "thin")
    .map((f) => `- ${f.text} → ${f.status === "answered" ? `답: ${f.answer}` : f.status === "skipped" ? "고객이 모른다고 함" : "묻지 않기로 함"}`)
    .join("\n");
  const scopeText = scope
    .filter((s) => s.confirmed && s.value)
    .map((s) => `- ${SCOPE_LABEL[s.key as ScopeKey] ?? s.key}: ${s.value}`)
    .join("\n");
  if (tellings.length) {
    const fromAi = await aiIssues(projectId, round, { groups, tellings: tRefs, showings: sRefs, scopeText, asked });
    for (const c of fromAi) if (!found.some((f) => f.key === c.key)) found.push(c);
  }

  // Decide what to ask now (code decides the order).
  const rank = (c: Candidate) => {
    const i = ORDER.indexOf(c.kind as (typeof ORDER)[number]);
    return i < 0 ? 99 : i;
  };
  found.sort((a, b) => rank(a) - rank(b));

  const toOpen: Candidate[] = [];
  const toTim: Candidate[] = [];
  for (const c of found) {
    const prior = followUps.filter((f) => f.key === c.key);
    if (prior.some((f) => f.status === "dismissed")) continue; // Tim said not to ask
    if (c.timOnly) {
      if (!prior.some((f) => f.status === "exception")) toTim.push(c);
      continue;
    }
    // Claude's judgements and sensitive stories are settled once answered;
    // other code rules are checked again against the data.
    if ((c.source === "ai" || c.kind === "sensitive") && prior.some((f) => f.status === "answered")) continue;
    const times = prior.filter((f) => f.status === "answered" || f.status === "skipped").length;
    if (times >= 2 || round > MAX_ROUNDS) {
      if (!prior.some((f) => f.status === "exception")) toTim.push(c);
      continue;
    }
    toOpen.push(c);
  }
  const now = toOpen.slice(0, MAX_OPEN);
  const row = (c: Candidate, status: string) => ({
    projectId,
    round,
    key: c.key,
    kind: c.kind,
    source: c.source,
    text: c.text,
    choices: c.choices,
    scopeKey: c.scopeKey ?? null,
    planItemId: c.planItemId ?? null,
    showingIds: c.showingIds ?? [],
    tellingId: c.tellingId ?? null,
    status,
  });
  await db.followUp.createMany({ data: [...now.map((c) => row(c, "open")), ...toTim.map((c) => row(c, "exception"))] });

  if (now.length) {
    await db.project.update({ where: { id: projectId }, data: { stage: 4, status: "followup" } });
  } else {
    // Nothing blocks: the writer takes over. Tim's exceptions stay on his list.
    await db.project.update({ where: { id: projectId }, data: { stage: 5, status: "draft_pending" } });
  }
  await db.event.create({
    data: { projectId, type: "check_done", detail: { round, asked: now.length, exceptions: toTim.length, found: found.length } },
  });
  if (!now.length) await generateDraft(projectId);
}

/** Called after every answer: when nothing is open any more, check again in the background. */
export async function openCount(projectId: string) {
  return db.followUp.count({ where: { projectId, status: "open" } });
}
