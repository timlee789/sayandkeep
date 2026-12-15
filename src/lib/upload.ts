import { NextResponse } from "next/server";
import { resolveToken } from "./access";
import { db } from "./db";
import { allowedMime, fileInfo, loadFile, removeFile, saveFile } from "./storage";

/** What the upload routes read from a received file (a File, or a file already in Blob). */
export type Uploaded = { type: string; name: string; size: number; arrayBuffer: () => Promise<ArrayBuffer> };

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

/** The story was erased while this file was on its way: the file goes too (the erase did not know it). True when erased. */
export async function dropIfErased(projectId: string, path: string): Promise<boolean> {
  if (!(await db.project.count({ where: { id: projectId, erasedAt: { not: null } } }))) return false;
  await removeFile(path);
  return true;
}
const gone = () => ({ error: NextResponse.json({ error: "링크를 쓸 수 없습니다." }, { status: 404 }) });

/** Shared checks for customer uploads. Returns the stored file or an error response. */
export async function receiveUpload(token: string, request: Request, field: string, opts: { helper?: boolean } = {}) {
  const found = await resolveToken(token);
  if (!found) return { error: NextResponse.json({ error: "링크를 쓸 수 없습니다." }, { status: 404 }) };
  // DEC-008: only the customer's own link may upload (checked before anything is stored).
  if (found.participant.role !== "subject" && !opts.helper) {
    return { error: NextResponse.json({ error: "이 링크로는 올릴 수 없습니다." }, { status: 403 }) };
  }
  const form = await request.formData();
  // Production: the browser already sent the file to Vercel Blob (sendUpload.ts); only its key comes here.
  const blobKey = String(form.get("blobKey") ?? "");
  if (blobKey) {
    const info = blobKey.startsWith(`${found.project.id}/`) ? await fileInfo(blobKey) : null;
    const type = info?.contentType || String(form.get("blobType") ?? "");
    if (!info || info.size === 0) return { error: NextResponse.json({ error: "파일이 없습니다." }, { status: 400 }) };
    if (info.size > MAX_UPLOAD_BYTES) return { error: NextResponse.json({ error: "파일이 너무 큽니다." }, { status: 413 }) };
    if (!allowedMime(type)) return { error: NextResponse.json({ error: "이 종류의 파일은 받을 수 없습니다." }, { status: 415 }) };
    const file: Uploaded = {
      type: type.split(";")[0],
      name: String(form.get("blobName") ?? "file").slice(0, 200),
      size: info.size,
      arrayBuffer: async () => new Uint8Array(await loadFile(blobKey)).buffer,
    };
    if (await dropIfErased(found.project.id, blobKey)) return gone();
    return { ...found, form, file, path: blobKey };
  }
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
  if (await dropIfErased(found.project.id, path)) return gone();
  return { ...found, form, file: file as Uploaded, path };
}
