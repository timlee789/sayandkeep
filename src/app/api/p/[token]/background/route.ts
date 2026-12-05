import { NextResponse } from "next/server";
import { receiveUpload } from "@/lib/upload";
import { removeFile } from "@/lib/storage";
import { backgroundScene, setCustomerBackground } from "@/lib/backgroundPhoto";

/**
 * The customer's own photo for one scene: ② 말하는 영상 background (Tim 2026-12-05), ① scene picture (DEC-042 D3).
 * Form: file (or blobKey in production), sceneId. Only the customer's own link (DEC-008).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/p/[token]/background">) {
  const { token } = await ctx.params;
  const up = await receiveUpload(token, request, "file");
  if ("error" in up) return up.error;
  const { project, participant, form, file, path } = up;
  const fail = async (error: string, status = 400) => {
    await removeFile(path).catch(() => {});
    return NextResponse.json({ error }, { status });
  };
  if (!file.type.startsWith("image/")) return fail("사진만 올릴 수 있어요.");
  const ok = await backgroundScene(project.id, String(form.get("sceneId") ?? ""));
  if ("error" in ok) return fail(ok.error ?? "", 409);
  const done = await setCustomerBackground({ projectId: project.id, sceneId: ok.scene.id, participantId: participant.id, path, name: file.name });
  if ("error" in done) return NextResponse.json({ error: done.error }, { status: 400 });
  return NextResponse.json({ ok: true, assetId: done.asset.id });
}
