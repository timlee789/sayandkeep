import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isAdmin, resolveToken } from "@/lib/access";
import { loadFile } from "@/lib/storage";

/** Private files: only the project's own link or the admin may read them. */
export async function GET(request: Request, ctx: RouteContext<"/api/file/[kind]/[id]">) {
  const { kind, id } = await ctx.params;
  const token = new URL(request.url).searchParams.get("t");

  let file: { projectId: string; path: string; mime: string } | null = null;
  if (kind === "showing") {
    const s = await db.showing.findUnique({ where: { id } });
    if (s) file = { projectId: s.projectId, path: s.filePath, mime: s.mime };
  } else if (kind === "voice") {
    const t = await db.telling.findUnique({ where: { id } });
    if (t?.audioPath) file = { projectId: t.projectId, path: t.audioPath, mime: t.audioMime ?? "audio/webm" };
  }
  if (!file) return new NextResponse("Not found", { status: 404 });

  let allowed = await isAdmin();
  if (!allowed && token) {
    const found = await resolveToken(token);
    allowed = found?.project.id === file.projectId;
  }
  if (!allowed) return new NextResponse("Not found", { status: 404 });

  const data = await loadFile(file.path);
  return new NextResponse(new Uint8Array(data), {
    headers: { "Content-Type": file.mime, "Cache-Control": "private, no-store" },
  });
}
