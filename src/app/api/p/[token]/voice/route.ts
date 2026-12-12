import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { afterTelling, logEvent } from "@/lib/flow";
import { receiveUpload } from "@/lib/upload";
import { validPlanItem } from "@/lib/plan";
import { transcribeTelling } from "@/lib/transcribe";
import { heardTopic, RECORD_MAX_SEC, storySeconds } from "@/lib/story";
import { ONE_STEP_MAX_SEC, oneStep } from "@/lib/oneStep";

const PARTS = ["topic", "story", "fix"] as const;

export async function POST(request: Request, ctx: RouteContext<"/api/p/[token]/voice">) {
  const { token } = await ctx.params;
  const up = await receiveUpload(token, request, "audio");
  if ("error" in up) return up.error;
  const duration = Number(up.form.get("duration") ?? 0);
  const v9 = up.project.flow === "v9";
  const wanted = String(up.form.get("part") ?? "story");
  const part = v9 && (PARTS as readonly string[]).includes(wanted) ? wanted : "story";
  // DEC-022: one story takes up to 30 minutes of recording (a little slack for the timer)
  if (v9 && part === "story" && (await storySeconds(up.project.id)) + (Number.isFinite(duration) ? duration : 0) > RECORD_MAX_SEC + 15) {
    return NextResponse.json({ error: "이 이야기는 녹음을 30분까지 받아요." }, { status: 413 });
  }
  // Tim 2026-12-11 이야기 넣기: the recording is the narration — up to 10 minutes, and not mixed with written parts
  if (v9 && part === "story" && oneStep(up.project)) {
    if ((await storySeconds(up.project.id)) + (Number.isFinite(duration) ? duration : 0) > ONE_STEP_MAX_SEC + 15)
      return NextResponse.json({ error: "영상은 10분까지 만들어요. [다 했어요]를 눌러 주세요." }, { status: 413 });
    if (await db.telling.count({ where: { projectId: up.project.id, part: "story", excluded: false, kind: "text" } }))
      return NextResponse.json({ error: "글로 쓰신 이야기에는 녹음을 넣을 수 없어요." }, { status: 409 });
  }
  const telling = await db.telling.create({
    data: {
      projectId: up.project.id,
      participantId: up.participant.id,
      planItemId: v9 ? null : await validPlanItem(up.project.id, up.form.get("planItemId")),
      kind: "voice",
      part,
      audioPath: up.path,
      audioMime: up.file.type,
      durationSec: Number.isFinite(duration) ? Math.round(duration) : null,
      // re-said words (unclear spot, opinion, "다르게 고쳐 주세요") are not part of the story
      excluded: part === "fix",
    },
  });
  await logEvent(up.project.id, "telling", { tellingId: telling.id, kind: "voice", part });
  // Voice -> text (separate service). If no service is set up or it fails, the voice is kept and Tim can retry later.
  const text = await transcribeTelling(telling.id);
  if (!v9) {
    await afterTelling(up.project.id, telling.id, Boolean(text));
    return NextResponse.json({ ok: true });
  }
  // v9: the AI does not answer or ask (design v9 §2). Topic → a one-line candidate; fix → the words back to the page.
  if (part === "topic" && text) await heardTopic(up.project.id, telling.id);
  return NextResponse.json({ ok: true, text: text ?? null });
}
