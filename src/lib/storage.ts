import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { del, get, head, issueSignedToken, presignUrl, put } from "@vercel/blob";
import { isKeepKey, keepInfo, keepLoad, keepSignedGet } from "./keep/store";
import { isR2Key, r2Download, r2Info, r2Load, r2Remove, r2SignedGet } from "./r2";

/**
 * Private file storage. Files are never public: they are served only through
 * /api/file after an access check.
 * - BLOB_READ_WRITE_TOKEN set (Vercel and the Mac worker in production): Vercel Blob, private store.
 * - Not set (development on the Mac): local disk under UPLOAD_DIR.
 * Either way a file is known by the same key, "<projectId>/<time>-<random>.<ext>".
 * Keys starting "keep_" (말씀만 하세요) go to ./keep/store.ts (the R2 keep bucket); only an erase deletes them (erase.ts removeStored).
 */
const root = () => path.resolve(process.env.UPLOAD_DIR || ".data/uploads");
/** Development (no Blob): where files live on this disk. Used by the resumable clip upload (DEC-050). */
export const diskRoot = root;
export const usesBlob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/heic": "heic",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "application/pdf": "pdf",
};

export function allowedMime(mime: string): boolean {
  return mime.split(";")[0] in EXT;
}

export const allowedMimes = () => Object.keys(EXT);

export function newKey(projectId: string, mime: string): string {
  const ext = EXT[mime.split(";")[0]] ?? "bin";
  return `${projectId}/${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`;
}

/** Keys are made by newKey; anything else (.., absolute paths, odd characters) is refused. */
function checkKey(key: string): string {
  if (!/^[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+$/.test(key) || key.includes("..")) throw new Error("bad path");
  return key;
}

/** true when `key` has the shape of a stored-file key (checkKey passes); false for anything else, e.g. Work-drive paths. */
export function isStoredKey(key: string): boolean {
  try {
    checkKey(key);
    return true;
  } catch {
    return false;
  }
}

export async function saveFile(projectId: string, mime: string, data: Buffer): Promise<string> {
  const key = newKey(projectId, mime);
  if (usesBlob()) {
    await put(key, data, { access: "private", contentType: mime.split(";")[0], addRandomSuffix: false });
    return key;
  }
  const abs = path.join(root(), key);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, data);
  return key;
}

export async function loadFile(key: string): Promise<Buffer> {
  checkKey(key);
  if (isKeepKey(key)) return keepLoad(key); // 말씀만 하세요
  if (isR2Key(key)) return r2Load(key); // DEC-050 ③ originals
  if (usesBlob()) {
    const res = await get(key, { access: "private" });
    if (!res || res.statusCode !== 200) throw new Error("file not found");
    return Buffer.from(await new Response(res.stream).arrayBuffer());
  }
  return readFile(path.join(root(), key));
}

/** Size and type of a stored file, or null when it is not there (used after a direct upload). */
export async function fileInfo(key: string): Promise<{ size: number; contentType: string } | null> {
  checkKey(key);
  if (isKeepKey(key)) return keepInfo(key).then((i) => i && { size: i.size, contentType: i.contentType ?? "" });
  if (isR2Key(key)) return r2Info(key);
  try {
    if (usesBlob()) {
      const h = await head(key);
      return { size: h.size, contentType: h.contentType };
    }
    const buf = await readFile(path.join(root(), key));
    return { size: buf.length, contentType: "" };
  } catch {
    return null;
  }
}

/** Only this machine's cached copy of a Blob file (the Mac worker, after the file was deleted on Vercel). */
export async function removeCachedCopy(key: string): Promise<void> {
  checkKey(key);
  await rm(path.join(process.env.FILE_CACHE_DIR || path.join(os.tmpdir(), "sayandkeep-files"), key), { force: true });
}

/** Delete a stored file for good (Blob or disk), and this machine's cached copy if there is one. */
export async function removeFile(key: string): Promise<void> {
  checkKey(key);
  if (isKeepKey(key)) return; // 말씀만 하세요: not here — only an erase deletes keep files (erase.ts removeStored → keepRemove)
  if (isR2Key(key)) await r2Remove(key);
  else if (usesBlob()) await del(key);
  else await rm(path.join(root(), key), { force: true });
  await rm(path.join(process.env.FILE_CACHE_DIR || path.join(os.tmpdir(), "sayandkeep-files"), key), { force: true });
}

/**
 * A path on this machine's disk (for ffmpeg). On Blob the file is downloaded once
 * into a cache folder; on disk it is the file itself.
 */
export async function localPath(key: string): Promise<string> {
  checkKey(key);
  if (!usesBlob() && !isR2Key(key) && !isKeepKey(key)) return path.join(root(), key);
  const abs = path.join(process.env.FILE_CACHE_DIR || path.join(os.tmpdir(), "sayandkeep-files"), key);
  try {
    await access(abs);
  } catch {
    if (isKeepKey(key)) {
      await mkdir(path.dirname(abs), { recursive: true });
      await writeFile(abs, await keepLoad(key));
      return abs;
    }
    if (isR2Key(key)) {
      await r2Download(key, abs); // streamed to disk: a clip can be 4 GB
      return abs;
    }
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, await loadFile(key));
  }
  return abs;
}

/**
 * Blob only: a link that works for a short time, for the browser to load a big file
 * (video) straight from storage. Vercel functions cannot send more than 4.5 MB.
 */
export async function signedUrl(key: string, minutes = 60): Promise<string> {
  checkKey(key);
  if (isKeepKey(key)) return keepSignedGet(key, minutes);
  if (isR2Key(key)) return r2SignedGet(key, minutes);
  const validUntil = Date.now() + minutes * 60 * 1000;
  const t = await issueSignedToken({ pathname: key, operations: ["get"], validUntil });
  const { presignedUrl } = await presignUrl(t, { operation: "get", pathname: key, access: "private", validUntil });
  return presignedUrl;
}
