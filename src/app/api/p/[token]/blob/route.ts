import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { resolveToken } from "@/lib/access";
import { MAX_UPLOAD_BYTES } from "@/lib/upload";
import { allowedMime, allowedMimes, newKey, usesBlob } from "@/lib/storage";

/**
 * Direct upload to Vercel Blob (production). Vercel functions take at most 4.5 MB,
 * and a story recording or a video is often bigger, so the browser sends the file
 * straight to Blob and then tells /voice, /show or /scene-asset its key.
 *   GET  ?type=audio/webm → { blob: false } on the Mac (send the file as before),
 *                           or { blob: true, key } — the name to upload under.
 *   POST                  → the Blob client asks here for a one-time upload token.
 * Only the customer's own link (DEC-008), only under its own project's folder.
 */
async function subject(token: string) {
  const found = await resolveToken(token);
  return found && found.participant.role === "subject" ? found : null;
}

export async function GET(request: Request, ctx: RouteContext<"/api/p/[token]/blob">) {
  if (!usesBlob()) return NextResponse.json({ blob: false });
  const { token } = await ctx.params;
  const found = await subject(token);
  if (!found) return NextResponse.json({ error: "링크를 쓸 수 없습니다." }, { status: 404 });
  const type = new URL(request.url).searchParams.get("type") ?? "";
  if (!allowedMime(type)) return NextResponse.json({ error: "이 종류의 파일은 받을 수 없습니다." }, { status: 415 });
  return NextResponse.json({ blob: true, key: newKey(found.project.id, type) });
}

export async function POST(request: Request, ctx: RouteContext<"/api/p/[token]/blob">) {
  const { token } = await ctx.params;
  const body = (await request.json()) as HandleUploadBody;
  try {
    const result = await handleUpload({
      request,
      body,
      onBeforeGenerateToken: async (pathname) => {
        const found = await subject(token);
        if (!found || !pathname.startsWith(`${found.project.id}/`)) throw new Error("not allowed");
        return {
          allowedContentTypes: allowedMimes(),
          maximumSizeInBytes: MAX_UPLOAD_BYTES,
          addRandomSuffix: false,
          allowOverwrite: false,
        };
      },
    });
    return NextResponse.json(result);
  } catch {
    return NextResponse.json({ error: "올릴 수 없습니다." }, { status: 400 });
  }
}
