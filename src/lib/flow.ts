import { db } from "./db";
import { listen, nextScopeKey } from "./guide";
import { DEFAULT_SCOPE_PROMPTS, SCOPE_KEYS, type ScopeKey, type ScopePrompts } from "./scope";

export async function logEvent(projectId: string, type: string, detail?: object) {
  await db.event.create({ data: { projectId, type, detail } });
}

async function prompts(projectId: string): Promise<ScopePrompts> {
  const guide = await db.projectGuide.findUnique({ where: { projectId } });
  return { ...DEFAULT_SCOPE_PROMPTS, ...((guide?.scopePrompts as ScopePrompts | null) ?? {}) };
}

/** Put exactly one scope question in front of the customer, if one is due. */
export async function raiseScopeAsk(projectId: string): Promise<boolean> {
  const key = await nextScopeKey(projectId);
  if (!key) return false;
  const p = (await prompts(projectId))[key];
  const item = await db.scopeItem.findUnique({ where: { projectId_key: { projectId, key } } });
  const proposed = item?.value && !item.confirmed ? item.value : null;
  await db.guideMessage.create({
    data: {
      projectId,
      kind: "scope_ask",
      scopeKey: key,
      proposed,
      text: proposed ? p.confirm.replaceAll("{value}", proposed) : p.ask,
    },
  });
  return true;
}

/**
 * If a scope question is already on screen and the customer has just said the
 * answer in their own story, turn it into "이렇게 들었어요, 맞나요?".
 */
async function refreshOpenAsk(projectId: string) {
  const open = await db.guideMessage.findFirst({
    where: { projectId, kind: "scope_ask", answeredAt: null },
  });
  if (!open?.scopeKey) return;
  const item = await db.scopeItem.findUnique({
    where: { projectId_key: { projectId, key: open.scopeKey } },
  });
  if (!item?.value || item.confirmed || item.value === open.proposed) return;
  const p = (await prompts(projectId))[open.scopeKey as ScopeKey];
  await db.guideMessage.update({
    where: { id: open.id },
    data: { proposed: item.value, text: p.confirm.replaceAll("{value}", item.value) },
  });
}

/** After the customer tells something: acknowledge, note what was heard, maybe confirm one scope item. */
export async function afterTelling(projectId: string, tellingId: string, hasText: boolean) {
  if (hasText) {
    const heard = await listen(projectId, tellingId);
    await db.guideMessage.create({ data: { projectId, kind: "ack", text: heard.ack } });
    for (const key of SCOPE_KEYS) {
      const value = heard.heard[key]?.trim();
      if (!value) continue;
      const existing = await db.scopeItem.findUnique({
        where: { projectId_key: { projectId, key } },
      });
      if (existing?.confirmed) continue; // never overwrite what the customer confirmed
      await db.scopeItem.upsert({
        where: { projectId_key: { projectId, key } },
        create: { projectId, key, value, source: "heard" },
        update: { value, source: "heard", deferred: false },
      });
    }
    if (heard.sensitive) {
      await logEvent(projectId, "sensitive_flag", {
        tellingId,
        note: heard.sensitiveNote,
        words: heard.sensitiveWords.map((w) => w.trim()).filter(Boolean).slice(0, 3),
      });
    }
    await refreshOpenAsk(projectId);
  } else {
    await db.guideMessage.create({
      data: {
        projectId,
        kind: "ack",
        text: "잘 들었습니다. 말씀하신 목소리를 그대로 저장해 두었어요.",
      },
    });
  }
  await raiseScopeAsk(projectId);
}

export async function answerScopeAsk(
  projectId: string,
  messageId: string,
  answer: { type: "yes" } | { type: "later" } | { type: "value"; value: string },
) {
  const msg = await db.guideMessage.findFirst({
    where: { id: messageId, projectId, kind: "scope_ask", answeredAt: null },
  });
  if (!msg?.scopeKey) return;
  const key = msg.scopeKey as ScopeKey;
  const where = { projectId_key: { projectId, key } };
  if (answer.type === "yes" && msg.proposed) {
    await db.scopeItem.update({ where, data: { confirmed: true, deferred: false } });
  } else if (answer.type === "value" && answer.value.trim()) {
    const value = answer.value.trim().slice(0, 500);
    await db.scopeItem.upsert({
      where,
      create: { projectId, key, value, source: "answered", confirmed: true },
      update: { value, source: "answered", confirmed: true, deferred: false },
    });
  } else {
    await db.scopeItem.upsert({
      where,
      create: { projectId, key, deferred: true },
      update: { deferred: true },
    });
  }
  await db.guideMessage.update({ where: { id: msg.id }, data: { answeredAt: new Date() } });
  await logEvent(projectId, "scope_answer", { key, type: answer.type });
}

export async function scopeSummary(projectId: string) {
  const items = await db.scopeItem.findMany({ where: { projectId } });
  return SCOPE_KEYS.map((key) => {
    const item = items.find((i) => i.key === key);
    return { key, value: item?.confirmed ? item.value : null };
  });
}
