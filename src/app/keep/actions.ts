"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { currentAccount } from "@/lib/customer";
import { keepEditText } from "@/lib/keep/access";
import { renewFamilyLink } from "@/lib/keep/family";
import { KEEP, KEPT } from "@/lib/keep/rules";
import { makeKeepPdf } from "@/lib/keep/story";

/** The logged-in customer's own keep story that is not removed, or throws. */
async function mine(id: string) {
  const a = await currentAccount();
  if (!a) throw new Error("먼저 들어와 주세요.");
  const p = await db.project.findFirst({ where: { id, accountId: a.id, service: KEEP, hiddenAt: null }, select: { id: true, status: true } });
  if (!p) throw new Error("이 이야기를 찾지 못했어요.");
  return p;
}

/** [제목 바꾸기]: the title in the shelf and in the PDF. An empty title changes nothing. */
export async function renameKeep(id: string, title: string) {
  const p = await mine(id);
  const t = title.replace(/\s+/g, " ").trim().slice(0, 60);
  if (!t) return;
  const draft = await db.draft.findFirst({ where: { projectId: id, status: "approved" }, orderBy: { version: "desc" }, select: { id: true, title: true } });
  if (draft?.title === t) return;
  await db.$transaction([
    db.project.update({ where: { id }, data: { topic: t } }),
    ...(draft ? [db.draft.update({ where: { id: draft.id }, data: { title: t } })] : []),
  ]);
  if (p.status === KEPT && draft) await makeKeepPdf(id);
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

/** [지우기]: off the shelf (hiddenAt). The files stay, and the story still counts for the month. */
export async function hideKeep(id: string) {
  await mine(id);
  await db.project.update({ where: { id }, data: { hiddenAt: new Date() } });
  refresh();
}

/** [링크 새로 만들기]: the old family link stops at once and a new one is made. Owner only (the logged-in account). */
export async function renewFamily() {
  const a = await currentAccount();
  if (!a) throw new Error("먼저 들어와 주세요.");
  await renewFamilyLink(a.id);
  refresh();
}
