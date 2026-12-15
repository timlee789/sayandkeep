"use server";

import { redirect } from "next/navigation";
import { currentAccount } from "@/lib/customer";
import { keepToVideo, type VideoChoice } from "@/lib/keep/toVideo";

/** 간직한 이야기로 영상 만들기: copy the kept part into a new video story and open it (the copy can take a while). */
export async function keepMakeVideo(keptId: string, service: VideoChoice, formData: FormData): Promise<void> {
  if (service !== "story" && service !== "talk") throw new Error("이 영상은 만들 수 없어요.");
  const a = await currentAccount();
  if (!a) redirect("/start");
  const g = String(formData.get("gender") ?? "");
  const gender = service === "story" ? (g === "m" || g === "f" ? g : null) : null;
  const r = await keepToVideo(a.id, keptId, service, gender);
  if ("link" in r) redirect(r.link);
  // the story already being made: the "쓰던 이야기가 있어요" question lives on /new
  if ("busy" in r) redirect(`/new?service=${service}`);
  throw new Error(r.error);
}
