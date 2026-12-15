import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/flow";
import { dropIfErased, receiveUpload } from "@/lib/upload";
import { scriptParts } from "@/lib/scriptRead";

/**
 * Tim 2026-12-06 (7-step 3 대본 녹음 · [내 목소리]): one part of the decided script, read by the customer in the
 * popup. The customer listened before sending, so it is kept as it is (a part read again replaces the older one).
 * No speech-to-text here: nothing is paid yet; the Mac worker finds the words after the payment (lib/ownVoice.ts).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/p/[token]/script-read">) {
  const { token } = await ctx.params;
  const up = await receiveUpload(token, request, "file");
  if ("error" in up) return up.error;
  const { project, participant, form, file, path } = up;
  if (project.status !== "look_confirm" || !project.steps7) return NextResponse.json({ error: "지금은 올릴 수 없습니다." }, { status: 409 });
  const no = Number(form.get("partNo"));
  const part = (await scriptParts(project.id)).find((p) => p.no === no);
  if (!part || !/^audio\//.test(file.type)) return NextResponse.json({ error: "이 부분에는 녹음을 올릴 수 없습니다." }, { status: 400 });
  await db.scriptRead.updateMany({ where: { projectId: project.id, no, status: "ok" }, data: { status: "replaced" } });
  await db.scriptRead.create({
    data: { projectId: project.id, participantId: participant.id, no, text: part.text, audioPath: path, audioMime: file.type },
  }).catch(async (e) => {
    await dropIfErased(project.id, path); // erased this moment: its rows are gone, so must the file be
    throw e;
  });
  await logEvent(project.id, "script_read", { no });
  return NextResponse.json({ ok: true });
}
