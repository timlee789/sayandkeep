import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/**
 * 말씀만 하세요 (keep): the customer's recordings and transcript PDFs live in their own Cloudflare R2 bucket
 * (sayandkeep-keep, private). Files are deleted only when the customer erases the story (keepRemove).
 *   R2_KEEP_ACCESS_KEY_ID / R2_KEEP_SECRET_ACCESS_KEY — a token scoped to that bucket. Never in files.
 *   R2_ENDPOINT (the same account endpoint as the clips bucket) · R2_KEEP_BUCKET (default sayandkeep-keep)
 * Without the keys, in development only, files go to local disk under UPLOAD_DIR and the "signed" links point
 * at /api/keep/dev/<key>. On Vercel without keys this throws: a customer's recording must never land on a
 * serverless disk.
 * Keys are "keep_<projectId>/<time>-<random>.<ext>". This file must not import ../storage (storage imports this).
 */
export const KEEP_PREFIX = "keep_";
export const isKeepKey = (key: string) => key.startsWith(KEEP_PREFIX);

const EXT: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "application/pdf": "pdf",
};
const MIME_OF_EXT: Record<string, string> = { webm: "audio/webm", m4a: "audio/mp4", mp3: "audio/mpeg", wav: "audio/wav", pdf: "application/pdf" };

const mimeOf = (key: string) => MIME_OF_EXT[key.split(".").pop() ?? ""] ?? "application/octet-stream";

export function keepKey(projectId: string, mime: string): string {
  const ext = EXT[mime.split(";")[0].trim()];
  if (!ext) throw new Error(`keep: unsupported type ${mime}`);
  const rand = randomBytes(6).toString("hex");
  return `${KEEP_PREFIX}${projectId}/${Date.now()}-${rand}.${ext}`;
}

/** Only keys made by keepKey (one folder, plain characters) are accepted; nothing can climb out of the folder. */
export function checkKeepKey(key: string): string {
  if (!/^keep_[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+$/.test(key) || key.includes("..")) throw new Error("bad path");
  return key;
}

const hasKeys = () => Boolean(process.env.R2_KEEP_ACCESS_KEY_ID && process.env.R2_KEEP_SECRET_ACCESS_KEY && process.env.R2_ENDPOINT);
const bucket = () => process.env.R2_KEEP_BUCKET || "sayandkeep-keep";
const diskRoot = () => path.resolve(process.env.UPLOAD_DIR || ".data/uploads");

/** true = R2; false = local disk (development only). Throws on Vercel without keys. */
function onR2(): boolean {
  if (hasKeys()) return true;
  if (process.env.VERCEL) throw new Error("keep storage is not configured");
  return false;
}

let client: S3Client | null = null;
function s3() {
  client ??= new S3Client({
    region: "auto",
    endpoint: process.env.R2_ENDPOINT,
    credentials: { accessKeyId: process.env.R2_KEEP_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_KEEP_SECRET_ACCESS_KEY! },
    // Same reason as r2.ts: no default checksum in signed links (the browser's real body would never match it).
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return client;
}

const devUrl = (key: string) => `/api/keep/dev/${key}`;

/** A link for the browser to PUT the recording straight to storage. */
export async function keepSignedPut(key: string, contentType: string, minutes = 60): Promise<string> {
  checkKeepKey(key);
  if (!onR2()) return devUrl(key);
  return getSignedUrl(s3(), new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType }), { expiresIn: minutes * 60 });
}

/** A link that works for a short time, for playing or downloading. */
export async function keepSignedGet(key: string, minutes = 60, downloadName?: string): Promise<string> {
  checkKeepKey(key);
  if (!onR2()) return devUrl(key);
  const cd = downloadName ? `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}` : undefined;
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key, ResponseContentDisposition: cd }), { expiresIn: minutes * 60 });
}

export async function keepPut(key: string, body: Uint8Array, contentType: string): Promise<void> {
  checkKeepKey(key);
  if (onR2()) {
    await s3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));
    return;
  }
  const abs = path.join(diskRoot(), key);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, body);
}

export async function keepLoad(key: string): Promise<Buffer> {
  checkKeepKey(key);
  if (onR2()) {
    const r = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }
  return readFile(path.join(diskRoot(), key));
}

/** The customers' (production) database, not a development one on this machine. */
export const isRemoteDb = (databaseUrl: string | undefined) => /neon|vercel/i.test(databaseUrl ?? "");

/**
 * A remote (production) database with no keep bucket settings: the recordings are in R2, where this machine cannot
 * reach them, and deleting on the local disk would look like success.
 */
export const keepKeysMissing = (databaseUrl: string | undefined, keys: boolean) => !keys && isRemoteDb(databaseUrl);

/** Delete a stored file (the customer erased the story). A file that is already gone is not an error. */
export async function keepRemove(key: string): Promise<void> {
  checkKeepKey(key);
  if (onR2()) {
    await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key })); // R2 answers 204 for a missing key
    return;
  }
  if (keepKeysMissing(process.env.DATABASE_URL, hasKeys())) throw new Error("keep storage is not configured");
  await rm(path.join(diskRoot(), key), { force: true });
}

/**
 * Every stored file of one story: the ones in keep_<projectId>/ and nowhere else (a recording uploaded and never registered
 * is found only here). Throws when the list cannot be read (the R2 token may not allow it, or there are no keys
 * for the customers' storage): an empty list would look like nothing is left.
 */
export async function keepFiles(projectId: string): Promise<string[]> {
  const folder = `${KEEP_PREFIX}${projectId}/`;
  checkKeepKey(`${folder}x`); // an odd or empty id never becomes a wider prefix
  const found: string[] = [];
  if (onR2()) {
    let next: string | undefined;
    do {
      const r = await s3().send(new ListObjectsV2Command({ Bucket: bucket(), Prefix: folder, ContinuationToken: next }));
      found.push(...(r.Contents ?? []).flatMap((x) => (x.Key ? [x.Key] : [])));
      next = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (next);
  } else {
    if (keepKeysMissing(process.env.DATABASE_URL, hasKeys())) throw new Error("keep storage is not configured");
    try {
      found.push(...(await readdir(path.join(diskRoot(), folder))).map((name) => `${folder}${name}`));
    } catch (e) {
      if ((e as { code?: string }).code !== "ENOENT") throw e;
    }
  }
  return found.filter((k) => k.startsWith(folder) && /^[A-Za-z0-9._-]+$/.test(k.slice(folder.length)) && !k.includes(".."));
}

/** Size (and type) of a stored file, or null when it is not there. */
export async function keepInfo(key: string): Promise<{ size: number; contentType?: string } | null> {
  checkKeepKey(key);
  try {
    if (onR2()) {
      const h = await s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
      return { size: Number(h.ContentLength ?? 0), contentType: h.ContentType || mimeOf(key) };
    }
    const buf = await readFile(path.join(diskRoot(), key));
    return { size: buf.length, contentType: mimeOf(key) };
  } catch (e) {
    // Only "not there" is null. Anything else (R2 down, bad keys, not configured) must not look like a missing file.
    const err = e as { name?: string; code?: string; $metadata?: { httpStatusCode?: number } };
    if (err.$metadata?.httpStatusCode === 404 || err.name === "NotFound" || err.name === "NoSuchKey" || err.code === "ENOENT") return null;
    throw e;
  }
}
