import { after, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { writeCharacter } from "@/lib/look";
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
  // Design v4 A5: the one photo of the main character (DEC-035·036) → the AI writes the character card.
  if (up.form.get("look") === "1" && ["look_photo", "look_confirm"].includes(up.project.status) && up.project.making === "v4") {
    if (!up.file.type.startsWith("image/")) return NextResponse.json({ error: "사진(그림 파일)을 골라 주세요." }, { status: 400 });
    await db.project.update({
      where: { id: up.project.id },
      data: { lookPhotoId: showing.id, lookWords: null, character: null, characterMeta: Prisma.DbNull, status: "look_confirm" },
    });
    await logEvent(up.project.id, "look_photo", { showingId: showing.id });
    after(() => writeCharacter(up.project.id));
    return NextResponse.json({ ok: true });
  }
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
