import { db } from "../db";
import { createStory, linkFor } from "../customer";
import { logEvent } from "../flow";
import { storySeconds } from "../story";
import { KEEP, KEPT, KEEP_STORY_MAX_SEC, keepMonthlyLimit, monthStartNY, real } from "./rules";
import { seriesTitle } from "./series";
import { KEEP_PREFIX, keepInfo, keepPut, keepRemove } from "./store";
import type { VideoChoice } from "./toVideo";

/** Cookie that remembers "start a keep story" through the login (20 minutes): "1", or the video it is for (story | talk). */
export const KEEP_COOKIE = "sk_keep_start";

/** Keep stories this account started this month (America/New_York), hidden and finished ones included. */
export async function keepUsage(accountId: string, now: Date = new Date()): Promise<{ used: number; limit: number }> {
  const used = await db.project.count({ where: { accountId, service: KEEP, keepSeriesId: null, createdAt: { gte: monthStartNY(now) } } });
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
 * `want`: the video the customer picked first (Tim 2026-12-15), remembered on the story. Without one, a story in progress
 * keeps the wish it has and a new story has none.
 */
export async function startKeep(accountId: string, now: Date = new Date(), want: VideoChoice | null = null): Promise<{ link: string } | { full: true }> {
  const open = await keepInProgress(accountId);
  if (open) {
    if (want) await db.project.update({ where: { id: open.id }, data: { wantVideo: want } });
    return { link: await linkFor(accountId, open.id) };
  }
  const { used, limit } = await keepUsage(accountId, now);
  if (used >= limit) return { full: true };
  const p = await createStory(accountId);
  await db.project.update({ where: { id: p.id }, data: { service: KEEP, steps7: true, status: "telling", paidAt: now, look: null, layoutC: false, wantVideo: want } });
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
  if ((await storySeconds(projectId)) + secs > KEEP_STORY_MAX_SEC + 15) return { error: "이 편은 녹음을 10분까지 받아요.", status: 413 };
  const info = await keepInfo(key);
  if (!info || info.size === 0) return { error: "녹음이 올라오지 않았어요. 한 번 더 눌러 주세요.", status: 400 };
  const telling = await db.telling.create({
    data: { projectId, participantId, kind: "voice", part: "story", audioPath: key, audioMime: mime.split(";")[0].trim() || null, durationSec: secs },
  });
  await logEvent(projectId, "telling", { tellingId: telling.id, kind: "voice", part: "story" });
  return { tellingId: telling.id };
}

/** What goes into the PDF. The date is the day the story was kept (Project.keptAt), so a later regeneration keeps it. */
export function keepPdfInput(
  project: { keptAt: Date | null },
  draft: { title: string; paragraphs: { text: string }[] },
  owner: string,
  seconds: number,
) {
  return { owner, title: draft.title.trim() || "나의 이야기", keptAt: project.keptAt ?? new Date(), seconds, paragraphs: draft.paragraphs.map((x) => x.text) };
}

/**
 * The PDF of the approved words: latest approved Draft -> keep_<projectId>/story-v<version>.pdf, and Project.keepPdfKey points at it.
 * Older PDFs stay in storage until the story is erased (erase.ts deletes every version). Returns the key.
 * Erased while the PDF was being made: the PDF is deleted again, and it throws.
 */
export async function makeKeepPdf(projectId: string): Promise<string> {
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { keptAt: true, account: { select: { name: true } }, participants: { where: { role: "subject" }, orderBy: { createdAt: "asc" }, take: 1, select: { name: true } } },
  });
  const draft = await db.draft.findFirst({
    where: { projectId, status: "approved" },
    orderBy: { version: "desc" },
    include: { paragraphs: { orderBy: { order: "asc" } } },
  });
  if (!draft) throw new Error("keep pdf: no approved text");
  const owner = real(project.participants[0]?.name) ?? real(project.account?.name) ?? "";
  const seconds = await storySeconds(projectId);
  // loaded here so that the video pages (start/actions.ts imports this file) do not carry pdf-lib and the font code
  const { makeStoryPdf } = await import("./pdf");
  const bytes = await makeStoryPdf(keepPdfInput(project, draft, owner, seconds));
  const key = `${KEEP_PREFIX}${projectId}/story-v${draft.version}.pdf`;
  await keepPut(key, bytes, "application/pdf");
  const n = await db.project.updateMany({ where: { id: projectId, erasedAt: null }, data: { keepPdfKey: key } });
  if (!n.count) {
    await keepRemove(key);
    throw new Error("keep pdf: the story was erased");
  }
  return key;
}

/**
 * [다 했어요]'s database step: telling -> hearing, once. Returns true only for the call that made the change
 * (that one starts the hearing job); a double tap gets false and starts nothing.
 */
export async function keepBeginHearing(projectId: string): Promise<boolean> {
  const r = await db.project.updateMany({ where: { id: projectId, service: KEEP, status: "telling" }, data: { status: "hearing", stage: 5 } });
  return r.count === 1;
}

/**
 * [이대로 간직하기]: the text being read becomes the kept text. The latest customer_review Draft is approved, other ones
 * being read are superseded, and the story is `kept` with the day it was kept (the PDF prints that day, so this comes before makeKeepPdf).
 * Already kept: nothing happens. No text to keep: throws. (approveText is for videos — its 10 minute check and next steps do not apply here.)
 */
export async function keepApprove(projectId: string): Promise<void> {
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { status: true, keepSeriesId: true } });
  if (project.status === KEPT) return;
  const draft = await db.draft.findFirst({ where: { projectId, status: "customer_review" }, orderBy: { version: "desc" }, select: { id: true, version: true } });
  if (!draft) throw new Error("간직할 글이 없어요.");
  const now = new Date();
  // part 2 and 3 carry the title of the series
  const title = project.keepSeriesId ? await seriesTitle(project.keepSeriesId) : null;
  await db.$transaction([
    db.draft.updateMany({ where: { projectId, id: { not: draft.id }, status: "customer_review" }, data: { status: "superseded" } }),
    db.draft.update({ where: { id: draft.id }, data: { status: "approved", approvedAt: now, ...(title ? { title } : {}) } }),
    db.project.update({ where: { id: projectId, erasedAt: null }, data: { status: KEPT, keptAt: now } }),
  ]);
  await logEvent(projectId, "kept", { version: draft.version });
}
