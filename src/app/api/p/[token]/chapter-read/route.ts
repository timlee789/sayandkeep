import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/flow";
import { receiveUpload } from "@/lib/upload";
import { loadFile } from "@/lib/storage";
import { transcribeBuffer, configuredProvider } from "@/lib/transcribe";
import type { Plan } from "@/lib/clips/common";
import { tidySpoken } from "@/lib/clips/voiceWeb";

/**
 * DEC-050 ③ 8절: one chapter's voice.
 *   mode=read  (voice_reading) → the customer read the chapter text: kept as ScriptRead no = chapter (older ones "replaced")
 *   mode=speak (voice_script, 길 B) → they spoke while watching: the words come back, fitted to the chapter's room
 * The file comes as in every recording (sendUpload: straight to Blob in production).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/p/[token]/chapter-read">) {
  const { token } = await ctx.params;
  const got = await receiveUpload(token, request, "audio");
  if ("error" in got) return got.error;
  const { project, participant, form, file, path } = got;
  if (project.videoKind !== "clips") return NextResponse.json({ error: "no" }, { status: 400 });
  // a recording with no sound in it (the microphone gave nothing) is refused here, not at the final render
  if (file.size < 2000) return NextResponse.json({ error: "녹음이 비어 있어요. 다시 녹음해 주세요." }, { status: 400 });
  const chapter = Number(form.get("chapter"));
  const mode = String(form.get("mode") ?? "read");
  const row = await db.editPlan.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" } });
  const plan = row?.json as Plan | undefined;
  const c = plan?.chapters[chapter];
  if (!row || !plan || !c) return NextResponse.json({ error: "장을 찾을 수 없어요." }, { status: 404 });

  if (mode === "speak") {
    if (project.status !== "voice_script") return NextResponse.json({ error: "지금은 할 수 없어요." }, { status: 409 });
    const p = configuredProvider();
    if (!p) return NextResponse.json({ error: "받아 적기를 할 수 없어요. 글로 써 주세요." }, { status: 503 });
    try {
      const heard = await transcribeBuffer(p, await loadFile(path), file.type);
      await db.job.create({ data: { projectId: project.id, type: "clips_speak", key: `clips_speak:${project.id}:${Date.now()}`, status: "done", model: heard.model, audioSeconds: Math.round(Number(form.get("duration")) || 30) } });
      const text = heard.text ? await tidySpoken(project.id, chapter, heard.text) : "";
      return NextResponse.json({ text, heard: heard.text });
    } catch {
      return NextResponse.json({ error: "잘 못 알아들었어요. 다시 해 주세요." }, { status: 502 });
    }
  }

  if (project.status !== "voice_reading") return NextResponse.json({ error: "지금은 녹음할 수 없어요." }, { status: 409 });
  await db.scriptRead.updateMany({ where: { projectId: project.id, no: chapter + 1, status: "ok" }, data: { status: "replaced" } });
  const r = await db.scriptRead.create({ data: { projectId: project.id, participantId: participant.id, no: chapter + 1, text: c.voice?.text ?? "", audioPath: path, audioMime: file.type } });
  await logEvent(project.id, "clips_chapter_read", { chapter: chapter + 1 });
  return NextResponse.json({ ok: true, id: r.id });
}
