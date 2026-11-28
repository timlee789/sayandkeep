import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { afterTelling, logEvent } from "@/lib/flow";
import { receiveUpload } from "@/lib/upload";
import { validPlanItem } from "@/lib/plan";
import { transcribeTelling } from "@/lib/transcribe";

export async function POST(request: Request, ctx: RouteContext<"/api/p/[token]/voice">) {
  const { token } = await ctx.params;
  const up = await receiveUpload(token, request, "audio");
  if ("error" in up) return up.error;
  const duration = Number(up.form.get("duration") ?? 0);
  const telling = await db.telling.create({
    data: {
      projectId: up.project.id,
      participantId: up.participant.id,
      planItemId: await validPlanItem(up.project.id, up.form.get("planItemId")),
      kind: "voice",
      audioPath: up.path,
      audioMime: up.file.type,
      durationSec: Number.isFinite(duration) ? Math.round(duration) : null,
    },
  });
  await logEvent(up.project.id, "telling", { tellingId: telling.id, kind: "voice" });
  // Voice -> text (separate service), then Claude listens to the text.
  // If no service is set up or it fails, the voice is kept and Tim can retry later.
  const text = await transcribeTelling(telling.id);
  await afterTelling(up.project.id, telling.id, Boolean(text));
  return NextResponse.json({ ok: true });
}
