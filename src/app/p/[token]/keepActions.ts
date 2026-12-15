"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { after } from "next/server";
import { db } from "@/lib/db";
import { resolveToken } from "@/lib/access";
import { saveCustomerEdit, startHearing } from "@/lib/story";
import { KEEP } from "@/lib/keep/rules";
import { startNextPart } from "@/lib/keep/series";
import { keepApprove, keepBeginHearing, makeKeepPdf } from "@/lib/keep/story";

/** [다 했어요] on the keep recording screen: write the words down (and ask about what was not heard, as the video services do). */
export async function keepDoneTelling(token: string) {
  const found = await resolveToken(token);
  if (!found) throw new Error("이 화면은 지난 링크예요. 보관 목록에서 이야기를 다시 열어 주세요.");
  const { project, participant } = found;
  if (participant.role !== "subject" || project.service !== KEEP) throw new Error("이 링크로는 할 수 없는 일입니다.");
  if (project.status !== "telling") throw new Error("지금은 할 수 없는 일이에요. 화면을 새로 열어 주세요.");
  const n = await db.telling.count({ where: { projectId: project.id, part: "story", excluded: false } });
  if (!n) throw new Error("아직 녹음하신 말씀이 없어요.");
  // the status moves on first, so the refreshed page already shows the waiting screen; a double tap starts no second job
  if (await keepBeginHearing(project.id)) after(() => startHearing(project.id));
  refresh();
}

/**
 * [이대로 간직하기]: keep the text on the screen (a hand-edited text becomes a new version first), then make the PDF a moment later.
 * An empty text is refused with nothing changed.
 */
export async function keepSaveText(token: string, formData: FormData) {
  const found = await resolveToken(token);
  if (!found) throw new Error("이 화면은 지난 링크예요. 보관 목록에서 이야기를 다시 열어 주세요.");
  const { project, participant } = found;
  if (participant.role !== "subject" || project.service !== KEEP) throw new Error("이 링크로는 할 수 없는 일입니다.");
  if (project.status !== "own_review") throw new Error("지금은 할 수 없는 일이에요. 화면을 새로 열어 주세요.");
  const text = String(formData.get("text") ?? "").replace(/\r/g, "").trim().slice(0, 20000);
  if (!text) throw new Error("글이 비어 있어요. 글을 적어 주세요.");
  // saveCustomerEdit makes a new version only when the words changed
  await saveCustomerEdit(project.id, "own", text);
  await keepApprove(project.id);
  after(() => makeKeepPdf(project.id));
  refresh();
}

/** [이어서 말하기]: start the next part (2 or 3) of this title and open its recording screen. */
export async function keepNextPart(token: string) {
  const found = await resolveToken(token);
  if (!found) throw new Error("이 화면은 지난 링크예요. 보관 목록에서 이야기를 다시 열어 주세요.");
  const { project, participant } = found;
  if (participant.role !== "subject" || project.service !== KEEP || !project.accountId) throw new Error("이 링크로는 할 수 없는 일입니다.");
  const r = await startNextPart(project.accountId, project.id);
  if ("error" in r) throw new Error(r.error);
  redirect(r.link);
}
