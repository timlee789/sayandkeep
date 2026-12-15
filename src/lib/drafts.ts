import { db } from "./db";
import { inLane, laneOf } from "./customer";
import { logEvent } from "./flow";
import { addText } from "./texts";

/**
 * DEC-045 Q3 (Tim 2026-12-06): a story still being written (not paid) is put aside after DRAFT_DAYS without the
 * customer doing anything; DRAFT_REMIND_DAYS in, a text says so once. Nothing is deleted — the story is only
 * set aside (stoppedAt), shows as "쉬는 이야기" in 영상 리스트, and [다시 이어서 하기] brings it back.
 */
export const DRAFT_DAYS = 30;
export const DRAFT_REMIND_DAYS = 23;
const DAY = 24 * 60 * 60 * 1000;

/** What the site and the worker do by themselves; the rest is the customer (or Tim) acting on the story. */
const NOT_THE_CUSTOMER = ["text_due", "text_sent", "story_expired", "extra_added", "extras_due", "extras_paid"];

/** The last time the customer did something on this story. */
export async function lastActive(projectId: string, createdAt: Date) {
  const e = await db.event.findFirst({ where: { projectId, type: { notIn: NOT_THE_CUSTOMER } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  return e && e.createdAt > createdAt ? e.createdAt : createdAt;
}

/** Mac worker, about once a minute (scripts/worker.ts). */
export async function draftsTick(now = new Date()) {
  const drafts = await db.project.findMany({
    where: { steps7: true, paidAt: null, canceledAt: null, stoppedAt: null, accountId: { not: null }, status: { notIn: ["canceled", "delivered", "done"] }, createdAt: { lt: new Date(now.getTime() - DRAFT_REMIND_DAYS * DAY) } },
    select: { id: true, code: true, createdAt: true },
  });
  const reminded: string[] = [];
  const expired: string[] = [];
  for (const p of drafts) {
    const last = await lastActive(p.id, p.createdAt);
    const idle = now.getTime() - last.getTime();
    if (idle >= DRAFT_DAYS * DAY) {
      const n = await db.project.updateMany({ where: { id: p.id, stoppedAt: null, paidAt: null }, data: { stoppedAt: now } });
      if (n.count) {
        await db.textTodo.updateMany({ where: { projectId: p.id, kind: "draft_remind", status: "due" }, data: { status: "skipped" } });
        await logEvent(p.id, "story_expired", { days: DRAFT_DAYS });
        expired.push(p.code);
      }
    } else if (idle >= DRAFT_REMIND_DAYS * DAY) {
      const sent = await db.textTodo.count({ where: { projectId: p.id, kind: "draft_remind", createdAt: { gte: last } } });
      if (!sent) {
        await addText(p.id, "draft_remind");
        reminded.push(p.code);
      }
    }
  }
  return { reminded, expired };
}

/** [다시 이어서 하기] on a story put aside: back to being written, unless another one of its kind (a story, or an edit) is being made now. */
export async function resumeDraft(accountId: string, projectId: string) {
  const me = await db.project.findFirst({ where: { id: projectId, accountId }, select: { videoKind: true } });
  const other = await db.project.findFirst({
    where: { accountId, ...inLane(laneOf(me?.videoKind)), id: { not: projectId }, paidAt: null, canceledAt: null, stoppedAt: null, status: { notIn: ["canceled", "delivered", "done"] } },
    select: { id: true },
  });
  if (other) return { other: other.id };
  const n = await db.project.updateMany({ where: { id: projectId, accountId, paidAt: null, stoppedAt: { not: null } }, data: { stoppedAt: null } });
  if (n.count) await logEvent(projectId, "story_resumed");
  return { ok: true as const };
}
