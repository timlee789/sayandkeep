import { db } from "../db";
import { createStory, linkFor } from "../customer";
import { logEvent } from "../flow";
import { KEEP, KEPT, keepMonthlyLimit, monthStartNY } from "./rules";

/** Cookie that remembers "start a keep story" through the login (a day). */
export const KEEP_COOKIE = "sk_keep_start";

/** Keep stories this account started this month (America/New_York), hidden and finished ones included. */
export async function keepUsage(accountId: string, now: Date = new Date()): Promise<{ used: number; limit: number }> {
  const used = await db.project.count({ where: { accountId, service: KEEP, createdAt: { gte: monthStartNY(now) } } });
  return { used, limit: keepMonthlyLimit() };
}

/** The keep story still being told: not kept, not hidden, not canceled. */
export async function keepInProgress(accountId: string): Promise<{ id: string } | null> {
  return db.project.findFirst({
    where: { accountId, service: KEEP, status: { not: KEPT }, hiddenAt: null, canceledAt: null },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });
}

/**
 * [시작하기] on the fourth card: the story being told, or a new one, or { full } when the month's stories are used.
 * paidAt is filled at the start, so "the story still being written" (paidAt: null) never sees a keep story.
 */
export async function startKeep(accountId: string, now: Date = new Date()): Promise<{ link: string } | { full: true }> {
  const open = await keepInProgress(accountId);
  if (open) return { link: await linkFor(accountId, open.id) };
  const { used, limit } = await keepUsage(accountId, now);
  if (used >= limit) return { full: true };
  const p = await createStory(accountId);
  await db.project.update({ where: { id: p.id }, data: { service: KEEP, steps7: true, status: "telling", paidAt: now, look: null, layoutC: false } });
  await logEvent(p.id, "keep_started");
  return { link: await linkFor(accountId, p.id) };
}
