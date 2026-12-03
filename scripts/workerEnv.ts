import { existsSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";

/**
 * Settings for the Mac worker, loaded before anything else.
 * .env.worker (Tim fills it; never committed) holds the production DATABASE_URL (Neon)
 * and BLOB_READ_WRITE_TOKEN. Everything else (WORK_ROOT, ffmpeg, API keys) comes from .env.
 * dotenv does not overwrite, so .env.worker wins.
 */
const root = path.resolve(__dirname, "..");
const workerFile = path.join(root, ".env.worker");
export const workerEnvFound = existsSync(workerFile);
if (workerEnvFound) config({ path: workerFile, quiet: true });
config({ path: path.join(root, ".env"), quiet: true });

/** Where the DB is, without user or password. */
export function dbWhere(): string {
  try {
    return new URL(process.env.DATABASE_URL ?? "").hostname || "?";
  } catch {
    return "?";
  }
}
