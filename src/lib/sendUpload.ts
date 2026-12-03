/**
 * Browser side of every customer upload. On the Mac (no Blob) the file goes in the
 * form as before. In production it is sent straight to Vercel Blob first (Vercel
 * functions take at most 4.5 MB), and the form carries only its key.
 */
export async function postWithFile(token: string, endpoint: string, field: string, file: File, fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const info = (await fetch(`/api/p/${token}/blob?type=${encodeURIComponent(file.type)}`)
    .then((r) => r.json())
    .catch(() => ({ blob: false }))) as { blob?: boolean; key?: string };
  if (info.blob && info.key) {
    const { upload } = await import("@vercel/blob/client");
    await upload(info.key, file, { access: "private", handleUploadUrl: `/api/p/${token}/blob`, contentType: file.type, multipart: file.size > 50 * 1024 * 1024 });
    form.append("blobKey", info.key);
    form.append("blobName", file.name);
    form.append("blobType", file.type);
  } else {
    form.append(field, file);
  }
  return fetch(`/api/p/${token}/${endpoint}`, { method: "POST", body: form });
}
