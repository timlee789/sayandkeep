import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/flow";
import { receiveUpload } from "@/lib/upload";
import { addAsset, maybeReady, narrationBy, scriptMatch } from "@/lib/collect";
import { readLine } from "@/lib/reading";
import { blocksFor } from "@/lib/readBlocks";
import { wordTimesLogged } from "@/lib/ownVoice";

/**
 * Stage 8 upload: a picture/clip shot for a scene, or the customer's narration
 * recording. Only the customer's own link (DEC-008: no family links).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/p/[token]/scene-asset">) {
  const { token } = await ctx.params;
  const up = await receiveUpload(token, request, "file");
  if ("error" in up) return up.error;
  const { project, participant, form, file, path } = up;
  // DEC-038 ②: the customer reads the script scene by scene while the status is "reading"
  const reading = project.status === "reading";
  if (project.status !== "collecting_assets" && project.status !== "assets_ready" && !reading) {
    return NextResponse.json({ error: "지금은 올릴 수 없습니다." }, { status: 409 });
  }
  const kind = form.get("kind") === "narration" ? "narration" : "visual";
  const scene = await db.scene.findFirst({
    where: { id: String(form.get("sceneId") ?? ""), scenario: { projectId: project.id, status: "approved" } },
  });
  if (!scene) return NextResponse.json({ error: "장면을 찾을 수 없습니다." }, { status: 404 });

  // DEC-042 D2: one 30-second reading (several scenes). The customer listened before sending, so it is
  // approved as it is; the Mac worker cuts it per scene after [다 읽었어요] (lib/ownVoice.ts).
  if (form.get("kind") === "block") {
    if (!reading) return NextResponse.json({ error: "지금은 올릴 수 없습니다." }, { status: 409 });
    const no = Number(form.get("blockNo"));
    const b = (await blocksFor(project.id)).blocks.find((x) => x.no === no && x.sceneIds[0] === scene.id);
    if (!b || !/^audio\//.test(file.type)) return NextResponse.json({ error: "이 묶음에는 녹음을 올릴 수 없습니다." }, { status: 400 });
    const audio = Buffer.from(await file.arrayBuffer());
    const heard = await wordTimesLogged(project.id, audio, file.type, b.sec); // the words with their times, for the cut later
    await db.sceneAsset.updateMany({ where: { sceneId: scene.id, kind: "block", blockNo: no, status: { in: ["ok", "review"] } }, data: { status: "replaced" } });
    const asset = await db.sceneAsset.create({
      data: {
        sceneId: scene.id,
        kind: "block",
        source: "customer",
        participantId: participant.id,
        filePath: path,
        mime: file.type,
        originalName: `block${String(no).padStart(2, "0")}.${file.type.includes("mp4") ? "m4a" : "webm"}`,
        status: "ok",
        blockNo: no,
        block: { sceneIds: b.sceneIds, text: b.text, words: heard?.words ?? null },
        transcript: heard?.text ?? null,
        match: heard?.text ? scriptMatch(b.text, heard.text) : null,
      },
    });
    await logEvent(project.id, "reading_block", { no, match: asset.match });
    return NextResponse.json({ ok: true, match: asset.match });
  }

  if (kind === "visual") {
    const allowed = scene.choice === "shoot_self" || scene.choice === "customer_media";
    if (!allowed || !/^(image|video)\//.test(file.type)) {
      return NextResponse.json({ error: "이 장면에는 올릴 수 없습니다." }, { status: 400 });
    }
  } else {
    const mine = reading ? Boolean(readLine(scene)) : narrationBy({ ...scene, assets: [] }, project.narrationVoice) === "customer";
    if (!/^audio\//.test(file.type) || !mine) {
      return NextResponse.json({ error: "이 장면에는 녹음을 올릴 수 없습니다." }, { status: 400 });
    }
  }
  const audio = kind === "narration" ? Buffer.from(await file.arrayBuffer()) : undefined;
  const asset = await addAsset({
    sceneId: scene.id,
    kind,
    source: "customer",
    participantId: participant.id,
    filePath: path,
    mime: file.type,
    originalName: file.name,
    audio,
  });
  // ② the customer listens and approves each reading ([좋아요]) before it is used
  if (reading && kind === "narration") await db.sceneAsset.update({ where: { id: asset.id }, data: { status: "review" } });
  await logEvent(project.id, "scene_asset", { sceneId: scene.id, kind });
  await maybeReady(project.id);
  return NextResponse.json({ ok: true, match: asset.match, transcript: asset.transcript });
}
