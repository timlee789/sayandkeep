import { NextResponse } from "next/server";
import { resolveToken } from "./access";
import { allowedMime, saveFile } from "./storage";

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

/** Shared checks for customer uploads. Returns the stored file or an error response. */
export async function receiveUpload(token: string, request: Request, field: string, opts: { helper?: boolean } = {}) {
  const found = await resolveToken(token);
  if (!found) return { error: NextResponse.json({ error: "링크를 쓸 수 없습니다." }, { status: 404 }) };
  // Family links (stage 8) may only use the scene upload, checked before anything is stored.
  if (found.participant.role === "helper" && !opts.helper) {
    return { error: NextResponse.json({ error: "이 링크로는 올릴 수 없습니다." }, { status: 403 }) };
  }
  const form = await request.formData();
  const file = form.get(field);
  if (!(file instanceof File) || file.size === 0) {
    return { error: NextResponse.json({ error: "파일이 없습니다." }, { status: 400 }) };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { error: NextResponse.json({ error: "파일이 너무 큽니다." }, { status: 413 }) };
  }
  if (!allowedMime(file.type)) {
    return { error: NextResponse.json({ error: "이 종류의 파일은 받을 수 없습니다." }, { status: 415 }) };
  }
  const path = await saveFile(found.project.id, file.type, Buffer.from(await file.arrayBuffer()));
  return { ...found, form, file, path };
}
