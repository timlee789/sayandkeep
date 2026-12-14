import { db } from "../db";
import { createStory, linkFor } from "../customer";
import { logEvent } from "../flow";
import { storySeconds } from "../story";
import { KEEP, KEPT, KEEP_STORY_MAX_SEC, keepMonthlyLimit, monthStartNY } from "./rules";
import { keepInfo } from "./store";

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

/**
 * A recording the browser already PUT into keep storage: check it, then make its Telling (voice, part story).
 * The caller transcribes it afterwards. Nothing is created unless every check passes, so a failed upload leaves no half-made Telling.
 */
export async function registerKeepVoice(
  projectId: string,
  participantId: string,
  key: string,
  mime: string,
  durationSec: number,
): Promise<{ tellingId: string } | { error: string; status: number }> {
  if (!key.startsWith(`keep_${projectId}/`)) return { error: "이 녹음은 이 이야기의 것이 아니에요.", status: 400 };
  const project = await db.project.findUnique({ where: { id: projectId }, select: { service: true, status: true } });
  if (project?.service !== KEEP || project.status !== "telling") return { error: "지금은 녹음을 받을 수 없어요. 화면을 새로 열어 주세요.", status: 409 };
  const secs = Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec) : 0;
  if ((await storySeconds(projectId)) + secs > KEEP_STORY_MAX_SEC + 15) return { error: "이 이야기는 녹음을 30분까지 받아요.", status: 413 };
  const info = await keepInfo(key);
  if (!info || info.size === 0) return { error: "녹음이 올라오지 않았어요. 한 번 더 눌러 주세요.", status: 400 };
  const telling = await db.telling.create({
    data: { projectId, participantId, kind: "voice", part: "story", audioPath: key, audioMime: mime.split(";")[0].trim() || null, durationSec: secs },
  });
  await logEvent(projectId, "telling", { tellingId: telling.id, kind: "voice", part: "story" });
  return { tellingId: telling.id };
}
