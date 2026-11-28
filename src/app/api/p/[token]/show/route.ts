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
  // Stage 7: "맞는 사진이 있어요" — sent for one scene, so it is meant to be used there.
  const sceneId = String(up.form.get("sceneId") ?? "");
  if (sceneId && up.project.status === "scene_planning") {
    const scene = await db.scene.findFirst({
      where: { id: sceneId, scenario: { projectId: up.project.id, status: "approved" } },
    });
    if (scene) {
      const share = await db.scopeItem.findUnique({ where: { projectId_key: { projectId: up.project.id, key: "share" } } });
      const isPublic = Boolean(share?.value && /누구나|공개|유튜브|YouTube/i.test(share.value));
      await db.showing.update({ where: { id: showing.id }, data: { familyOk: true, publicOk: isPublic } });
      const ids = [...((scene.choiceShowingIds as string[] | null) ?? []), showing.id];
      await db.scene.update({ where: { id: scene.id }, data: { choice: "customer_media", choiceShowingIds: ids } });
    }
  }
  return NextResponse.json({ ok: true });
}
