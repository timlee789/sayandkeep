import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/flow";
import { receiveUpload } from "@/lib/upload";
import { validPlanItem } from "@/lib/plan";

export async function POST(request: Request, ctx: RouteContext<"/api/p/[token]/show">) {
  const { token } = await ctx.params;
  const up = await receiveUpload(token, request, "file");
  if ("error" in up) return up.error;
  const note = String(up.form.get("note") ?? "").trim() || null;
  const showing = await db.showing.create({
    data: {
      projectId: up.project.id,
      participantId: up.participant.id,
      planItemId: await validPlanItem(up.project.id, up.form.get("planItemId")),
      filePath: up.path,
      mime: up.file.type,
      originalName: up.file.name.slice(0, 200),
      sizeBytes: up.file.size,
      note,
    },
  });
  await logEvent(up.project.id, "showing", { showingId: showing.id });
  return NextResponse.json({ ok: true });
}
