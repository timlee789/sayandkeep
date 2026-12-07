import { db } from "./db";
import { logEvent } from "./flow";

/**
 * DEC-022: what the AI has cost for one story, and an alert for Tim when it passes COST_ALERT_USD ($5).
 * Prices per million tokens (Claude Opus 5.5 $4/$20, Sonnet 5.5 $2/$10); speech to text about $0.006 a minute.
 * Pictures and clips made on the RTX 5090 are not counted (no money); Atlas is not counted yet.
 */
const PER_M: [RegExp, number, number][] = [
  [/sonnet/, 2, 10],
  [/haiku/, 1, 5],
  [/opus|fable|claude/, 4, 20],
];
const TRANSCRIBE_PER_MIN = 0.006;

export const costAlertUsd = () => {
  const n = Number(process.env.COST_ALERT_USD);
  return process.env.COST_ALERT_USD && Number.isFinite(n) && n > 0 ? n : 5;
};

type J = { model: string | null; inputTokens: number | null; outputTokens: number | null; audioSeconds: number | null };
export function jobUsd(j: J) {
  const m = j.model ?? "";
  if (m.includes("transcribe") || m.includes("whisper")) return ((j.audioSeconds ?? 0) / 60) * TRANSCRIBE_PER_MIN;
  const p = PER_M.find(([re]) => re.test(m));
  if (!p) return 0;
  return ((j.inputTokens ?? 0) * p[1] + (j.outputTokens ?? 0) * p[2]) / 1e6;
}

/**
 * Tim 2026-12-07: every Claude call of a story leaves a Job row, so the cost (and the $5 alert) sees it. For the
 * calls that had none: the circle-fix plan (sceneFix.planFix) and the prompt rewrite (aiGen.revisePrompt).
 * Never throws.
 */
export async function logClaude(projectId: string | null | undefined, type: string, res: { model: string; usage: { input_tokens: number; output_tokens: number } } | null, error?: unknown) {
  if (!projectId) return;
  const key = `${type}:${projectId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  try {
    await db.job.create({
      data: res
        ? { projectId, type, key, status: "done", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens }
        : { projectId, type, key, status: "failed", error: error instanceof Error ? error.message.slice(0, 300) : "unknown error" },
    });
    if (res) await checkCost(projectId);
  } catch {
    // a record must never break the fix
  }
}

export async function projectCostUsd(projectId: string) {
  const jobs = await db.job.findMany({ where: { projectId }, select: { model: true, inputTokens: true, outputTokens: true, audioSeconds: true } });
  return jobs.reduce((n, j) => n + jobUsd(j), 0);
}

/** After an AI job: one "cost_alert" event (shown on the admin story page and /test) the first time the story passes the line. Never throws. */
export async function checkCost(projectId: string) {
  try {
    if (await db.event.count({ where: { projectId, type: "cost_alert" } })) return;
    const usd = await projectCostUsd(projectId);
    if (usd < costAlertUsd()) return;
    await logEvent(projectId, "cost_alert", { usd: Math.round(usd * 100) / 100, line: costAlertUsd() });
    console.warn(`[cost] project ${projectId}: AI cost $${usd.toFixed(2)} passed $${costAlertUsd()}`);
  } catch {
    // an alert must never break the story
  }
}
