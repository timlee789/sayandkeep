import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";

/**
 * Private file storage. Local disk in development; swap these two functions
 * for Cloudflare R2 in production (design v3 §5). Files are never public:
 * they are served only through /api/file after an access check.
 */
const root = () => path.resolve(process.env.UPLOAD_DIR || ".data/uploads");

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

export async function saveFile(projectId: string, mime: string, data: Buffer): Promise<string> {
  const ext = EXT[mime.split(";")[0]] ?? "bin";
  const rel = path.join(projectId, `${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`);
  const abs = path.join(root(), rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, data);
  return rel;
}

/** Absolute path of a stored file (for ffmpeg). Same safety check as loadFile. */
export function absolutePath(rel: string): string {
  const abs = path.resolve(root(), rel);
  if (!abs.startsWith(root() + path.sep)) throw new Error("bad path");
  return abs;
}

export async function loadFile(rel: string): Promise<Buffer> {
  const abs = path.resolve(root(), rel);
  if (!abs.startsWith(root() + path.sep)) throw new Error("bad path");
  return readFile(abs);
}
