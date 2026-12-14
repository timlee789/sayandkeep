"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { db } from "@/lib/db";
import { resolveToken } from "@/lib/access";
import { startHearing } from "@/lib/story";
import { KEEP } from "@/lib/keep/rules";

/** [다 했어요] on the keep recording screen: write the words down (and ask about what was not heard, as the video services do). */
export async function keepDoneTelling(token: string) {
  const found = await resolveToken(token);
  if (!found) throw new Error("이 화면은 지난 링크예요. 보관 목록에서 이야기를 다시 열어 주세요.");
  const { project, participant } = found;
  if (participant.role !== "subject" || project.service !== KEEP) throw new Error("이 링크로는 할 수 없는 일입니다.");
  if (project.status !== "telling") throw new Error("지금은 할 수 없는 일이에요. 화면을 새로 열어 주세요.");
  const n = await db.telling.count({ where: { projectId: project.id, part: "story", excluded: false } });
  if (!n) throw new Error("아직 녹음하신 말씀이 없어요.");
  after(() => startHearing(project.id));
  refresh();
}
