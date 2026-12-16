import { db } from "../db";
import { createStory, linkFor } from "../customer";
import { logEvent } from "../flow";
import { KEEP, KEPT, KEEP_MAX_PARTS, emptyKeep } from "./rules";

/** Shown when another story is still being told. */
export const BUSY = "말씀하시던 이야기가 있어요. 그 이야기를 먼저 마치고 이어서 말해 주세요.";

/** Part 1's id: a part 2/3 points at it (keepSeriesId), part 1 is its own root. */
export const seriesRoot = (p: { id: string; keepSeriesId: string | null }): string => p.keepSeriesId ?? p.id;

/**
 * Title of the series: part 1's latest approved Draft; when part 1 has none (erased: its drafts are deleted), the newest
 * approved Draft title among the title's other parts; else "나의 이야기". renameKeep gives all parts the same title.
 */
export async function seriesTitle(rootId: string): Promise<string> {
  const d = await db.draft.findFirst({ where: { projectId: rootId, status: "approved" }, orderBy: { version: "desc" }, select: { title: true } });
  if (d?.title.trim()) return d.title.trim();
  const others = await db.draft.findMany({
    where: { status: "approved", project: { keepSeriesId: rootId, service: KEEP } },
    orderBy: { createdAt: "desc" },
    select: { title: true },
  });
  return others.find((x) => x.title.trim())?.title.trim() || "나의 이야기";
}

/** All parts of the title, part 1 first. */
async function partsOf(accountId: string, rootId: string) {
  const rows = await db.project.findMany({
    where: { accountId, service: KEEP, OR: [{ id: rootId }, { keepSeriesId: rootId }] },
    select: { id: true, status: true, keepPart: true, hiddenAt: true },
  });
  return rows.sort((a, b) => (a.keepPart ?? 1) - (b.keepPart ?? 1));
}

/** Part numbers are never reused: highest existing part (removed ones included) + 1. */
const highest = (parts: { keepPart: number | null }[]) => Math.max(0, ...parts.map((x) => x.keepPart ?? 1));

/** 2 or 3 when another part may start, null when 3 numbers are used or the last part still shown is not kept yet. */
export async function nextPartNo(accountId: string, rootId: string): Promise<number | null> {
  const parts = await partsOf(accountId, rootId);
  const last = parts.filter((x) => !x.hiddenAt).at(-1);
  if (!last || last.status !== KEPT || highest(parts) >= KEEP_MAX_PARTS) return null;
  return highest(parts) + 1;
}

/**
 * [다음 편 말씀하기]: a new keep story that is part 2 or 3 of the same title. `projectId` is any part of it.
 * Parts do not use the month (keepUsage counts part 1 only). This title's next part already being told is returned instead;
 * any other story being told refuses ({ error: BUSY }): the customer finishes it first.
 * The video wanted (wantVideo) goes on to the new part.
 * Two taps at once: the unique (keepSeriesId, keepPart) lets one create win; the other gets the winner's link.
 */
export async function startNextPart(accountId: string, projectId: string): Promise<{ link: string } | { error: string }> {
  const from = await db.project.findFirst({ where: { id: projectId, accountId, service: KEEP, hiddenAt: null }, select: { id: true, keepSeriesId: true, wantVideo: true } });
  if (!from) return { error: "이 이야기를 찾을 수 없어요." };
  const root = seriesRoot(from);
  const openWhere = { accountId, service: KEEP, status: { not: KEPT }, hiddenAt: null, canceledAt: null };
  // this title's next part already being told (a second tap, or asked again): its link
  const mineOpen = await db.project.findFirst({ where: { ...openWhere, keepSeriesId: root, id: { not: from.id } }, orderBy: { updatedAt: "desc" }, select: { id: true } });
  if (mineOpen) return { link: await linkFor(accountId, mineOpen.id) };
  // another story being told (something is recorded in it): it is finished first (opening it here would let the customer think they tell this title's next part).
  // The given story itself being told is not "next": it falls through to the error below.
  // (no NOT on keepSeriesId: a standalone story has NULL there and would be lost; this title's open part returned above)
  const other = await db.project.findFirst({ where: { ...openWhere, id: { not: from.id }, NOT: emptyKeep }, select: { id: true } });
  if (other) return { error: BUSY };
  const parts = await partsOf(accountId, root);
  if (highest(parts) >= KEEP_MAX_PARTS) return { error: "한 제목에 3편까지 말씀하실 수 있어요." };
  const no = await nextPartNo(accountId, root);
  if (!no) return { error: "앞 편을 간직한 뒤에 이어서 말씀하실 수 있어요." };
  const topic = await seriesTitle(root);
  try {
    const p = await createStory(accountId, { service: KEEP, steps7: true, status: "telling", paidAt: new Date(), look: null, layoutC: false, keepSeriesId: root, keepPart: no, topic, wantVideo: from.wantVideo });
    await logEvent(p.id, "keep_part_started", { root, part: no });
    return { link: await linkFor(accountId, p.id) };
  } catch (e) {
    if ((e as { code?: string }).code !== "P2002") throw e;
    const same = await db.project.findFirst({ where: { accountId, service: KEEP, keepSeriesId: root, keepPart: no }, select: { id: true } });
    if (!same) throw e;
    return { link: await linkFor(accountId, same.id) };
  }
}

/**
 * [제목 바꾸기]: one title for every part of it (any part's id). Erased parts are left out: nothing is written back on them.
 * Returns the kept parts whose PDF must be made again. An empty title changes nothing: null.
 */
export async function renameTitle(part: { id: string; keepSeriesId: string | null; accountId: string | null }, title: string): Promise<string[] | null> {
  const t = title.replace(/\s+/g, " ").trim().slice(0, 60);
  if (!t) return null;
  const root = seriesRoot(part);
  const parts = await db.project.findMany({
    where: { accountId: part.accountId, service: KEEP, erasedAt: null, OR: [{ id: root }, { keepSeriesId: root }] },
    select: { id: true, status: true },
  });
  const ids = parts.map((x) => x.id);
  const drafts = await db.draft.findMany({ where: { projectId: { in: ids }, status: "approved" }, orderBy: { version: "desc" }, select: { id: true, projectId: true, title: true } });
  const latest = new Map<string, { id: string; title: string }>();
  for (const d of drafts) if (!latest.has(d.projectId)) latest.set(d.projectId, d);
  const stale = [...latest.entries()].filter(([, d]) => d.title !== t);
  const topicChange = await db.project.count({ where: { id: { in: ids }, OR: [{ topic: null }, { topic: { not: t } }] } });
  if (!stale.length && !topicChange) return null;
  await db.$transaction([
    db.project.updateMany({ where: { id: { in: ids }, erasedAt: null }, data: { topic: t } }),
    ...stale.map(([, d]) => db.draft.updateMany({ where: { id: d.id }, data: { title: t } })),
  ]);
  return stale.map(([id]) => id).filter((id) => parts.find((x) => x.id === id)?.status === KEPT);
}
