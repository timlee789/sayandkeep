import { config } from "dotenv";
import path from "node:path";
import { readFile } from "node:fs/promises";

/**
 * 말씀만 하세요 (keep) — LOCAL end-to-end helper (development DB only, like clips-e2e.ts).
 *   npx tsx scripts/keep-e2e.ts <base-url> <audio-file>
 * Makes a test account's keep story, then does what the browser does for one recording: ask /keep-voice for a
 * storage link, PUT the file there, POST it (this transcribes it for real). Prints the customer link and the Telling.
 * A browser cannot be given a local file by a script, so this stands in for the microphone.
 */
config({ path: path.join(__dirname, "..", ".env"), quiet: true });
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "") || process.env.BLOB_READ_WRITE_TOKEN) {
  console.error("keep-e2e: production settings found — refusing to run.");
  process.exit(1);
}
const TEST_PHONE = "+15550100062";
const TYPES: Record<string, string> = { ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".webm": "audio/webm", ".wav": "audio/wav" };

async function main() {
  const [base, file, secs] = process.argv.slice(2);
  if (!base || !file) throw new Error("usage: keep-e2e.ts <base-url> <audio-file> [seconds]");
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) throw new Error(`unsupported file type: ${file}`);
  const { db } = await import("../src/lib/db");
  const { startKeep } = await import("../src/lib/keep/story");
  const account = await db.account.upsert({ where: { phone: TEST_PHONE }, update: {}, create: { phone: TEST_PHONE, name: "keep 시험" } });
  const r = await startKeep(account.id);
  if (!("link" in r)) throw new Error("the test account used up its month");
  const token = decodeURIComponent(r.link.split("/p/")[1]);
  const api = `${base}/api/p/${encodeURIComponent(token)}/keep-voice`;

  const first = await fetch(`${api}?type=${encodeURIComponent(type)}`);
  if (!first.ok) throw new Error(`GET ${first.status} ${await first.text()}`);
  const { url, key } = (await first.json()) as { url: string; key: string };
  const body = await readFile(file);
  const put = await fetch(new URL(url, base), { method: "PUT", body, headers: { "Content-Type": type } });
  if (!put.ok) throw new Error(`PUT ${put.status}`);
  const duration = Number(secs ?? 30);
  const post = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, duration, type }) });
  const j = await post.json();
  if (!post.ok) throw new Error(`POST ${post.status} ${JSON.stringify(j)}`);

  const project = await db.project.findFirstOrThrow({ where: { accountId: account.id, service: "keep" }, orderBy: { createdAt: "desc" } });
  const t = await db.telling.findFirstOrThrow({ where: { projectId: project.id }, orderBy: { createdAt: "desc" } });
  console.log(JSON.stringify({ key, tellingId: t.id, audioPath: t.audioPath, transcribed: t.transcribed, text: t.text }, null, 2));
  console.log(`${base}${r.link}`);
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
