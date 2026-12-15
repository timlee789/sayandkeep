"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { currentAccount } from "@/lib/customer";
import { keepEditText } from "@/lib/keep/access";
import { renewFamilyLink } from "@/lib/keep/family";
import { KEEP, KEPT } from "@/lib/keep/rules";
import { seriesRoot, startNextPart } from "@/lib/keep/series";
import { makeKeepPdf } from "@/lib/keep/story";

/** The logged-in customer's own keep story that is not removed, or throws. */
async function mine(id: string) {
  const a = await currentAccount();
  if (!a) throw new Error("먼저 들어와 주세요.");
  const p = await db.project.findFirst({ where: { id, accountId: a.id, service: KEEP, hiddenAt: null }, select: { id: true, status: true, keepSeriesId: true, accountId: true } });
  if (!p) throw new Error("이 이야기를 찾지 못했어요.");
  return p;
}

/** [제목 바꾸기]: the title in the shelf and in the PDF. All parts of the title get it. An empty title changes nothing. */
export async function renameKeep(id: string, title: string) {
  const p = await mine(id);
  const t = title.replace(/\s+/g, " ").trim().slice(0, 60);
  if (!t) return;
  const root = seriesRoot(p);
  const parts = await db.project.findMany({ where: { accountId: p.accountId, service: KEEP, OR: [{ id: root }, { keepSeriesId: root }] }, select: { id: true, status: true } });
  const drafts = await db.draft.findMany({
    where: { projectId: { in: parts.map((x) => x.id) }, status: "approved" },
    orderBy: { version: "desc" },
    select: { id: true, projectId: true, title: true },
  });
  const latest = new Map<string, { id: string; title: string }>();
  for (const d of drafts) if (!latest.has(d.projectId)) latest.set(d.projectId, d);
  const stale = [...latest.entries()].filter(([, d]) => d.title !== t);
  const topicChange = await db.project.count({ where: { id: { in: parts.map((x) => x.id) }, OR: [{ topic: null }, { topic: { not: t } }] } });
  if (!stale.length && !topicChange) return;
  await db.$transaction([
    db.project.updateMany({ where: { id: { in: parts.map((x) => x.id) } }, data: { topic: t } }),
    ...stale.map(([, d]) => db.draft.update({ where: { id: d.id }, data: { title: t } })),
  ]);
  for (const [pid] of stale) if (parts.find((x) => x.id === pid)?.status === KEPT) await makeKeepPdf(pid);
  refresh();
}

export async function renameKeepForm(id: string, formData: FormData) {
  await renameKeep(id, String(formData.get("title") ?? ""));
}

/**
 * [글 고치기] saved: a new approved version, then the PDF is made again before the screen moves on
 * (awaited, not after(): the next [PDF 받기] must already be the new one — a stale keepPdfKey would be served as it is).
 */
export async function editKeep(id: string, formData: FormData) {
  const p = await mine(id);
  if (p.status === KEPT && (await keepEditText(id, String(formData.get("text") ?? "")))) await makeKeepPdf(id);
  redirect("/keep");
}

/** [가족에게 안 보이기] / [가족에게 보이기] */
export async function setFamilyHidden(id: string, hidden: boolean) {
  await mine(id);
  await db.project.update({ where: { id }, data: { familyHidden: hidden } });
  refresh();
}

/** [지우기]: really deletes the story (erase.ts). The empty row stays, so the story still counts for the month. */
export async function hideKeep(id: string) {
  // not mine(): it filters hiddenAt: null, so a second tap would throw; eraseStory checks owner and service itself
  const a = await currentAccount();
  if (!a) throw new Error("먼저 들어와 주세요.");
  const { eraseStory } = await import("@/lib/erase");
  await eraseStory(a.id, id, "keep");
  refresh();
}

/** [이어서 말하기 (n편)] on the shelf: start the next part of this title (any part's id) and open its recording screen. */
export async function keepNextPartById(id: string) {
  const p = await mine(id);
  if (!p.accountId) throw new Error("이 이야기를 찾지 못했어요.");
  const r = await startNextPart(p.accountId, p.id);
  if ("error" in r) throw new Error(r.error);
  redirect(r.link);
}

/** [링크 새로 만들기]: the old family link stops at once and a new one is made. Owner only (the logged-in account). */
export async function renewFamily() {
  const a = await currentAccount();
  if (!a) throw new Error("먼저 들어와 주세요.");
  await renewFamilyLink(a.id);
  refresh();
}
