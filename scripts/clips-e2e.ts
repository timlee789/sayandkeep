import { config } from "dotenv";
import path from "node:path";
import { open, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";

/**
 * DEC-050 ③ 영상 편집 — LOCAL end-to-end helper (development DB only, like clips-worker.ts).
 *   npx tsx scripts/clips-e2e.ts <base-url> <file>...
 * Makes a test account's ③ story, uploads the files through the real resumable API (/api/p/<token>/clip,
 * disk or R2 mode, 8 MB parts) and prints the customer link. Browsers cannot be given local files by a script,
 * so this stands in for the file picker; every screen after that is used in the browser as a customer.
 */
config({ path: path.join(__dirname, "..", ".env"), quiet: true });
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "") || process.env.BLOB_READ_WRITE_TOKEN) {
  console.error("clips-e2e: production settings found — refusing to run.");
  process.exit(1);
}
const TEST_PHONE = "+15550100050";

async function main() {
  const [base, ...files] = process.argv.slice(2);
  if (!base || !files.length) throw new Error("usage: clips-e2e.ts <base-url> <file>...");
  const { db } = await import("../src/lib/db");
  const { startDraft } = await import("../src/lib/customer");
  const account = await db.account.upsert({ where: { phone: TEST_PHONE }, update: {}, create: { phone: TEST_PHONE, name: "③ 시험" } });
  // the test account's unpaid stories are put aside so a new one can start
  await db.project.updateMany({ where: { accountId: account.id, paidAt: null, stoppedAt: null }, data: { stoppedAt: new Date() } });
  const link = await startDraft(account.id, "clips");
  if (!link) throw new Error("no story");
  const token = decodeURIComponent(link.split("/p/")[1]);
  const api = `${base}/api/p/${encodeURIComponent(token)}/clip`;
  const post = async (body: object) => {
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(j)}`);
    return j;
  };
  for (const f of files) {
    const size = (await stat(f)).size;
    const name = path.basename(f);
    const t0 = Date.now();
    // the browser reads a video's length before it uploads; do the same here
    const durationSec = /\.(mp4|mov)$/i.test(name) ? Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString()) : undefined;
    const s = await post({ action: "start", name, type: "", size, durationSec });
    if (s.mode !== "disk" && s.mode !== "r2") throw new Error(`unexpected mode ${s.mode}`);
    const have = new Set<number>(s.have);
    const fh = await open(f, "r");
    const parts = Math.ceil(size / s.partBytes);
    for (let n = 1; n <= parts; n++) {
      if (have.has(n)) continue; // parts are numbered from 1, like the browser's
      const len = Math.min(s.partBytes, size - (n - 1) * s.partBytes);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, (n - 1) * s.partBytes);
      // r2: a signed link per part, straight to the bucket (like the browser)
      const url = s.mode === "r2" ? (await post({ action: "sign", id: s.id, parts: [n] })).urls[0].url : `${api}?id=${s.id}&part=${n}`;
      const r = await fetch(url, { method: "PUT", body: buf });
      if (!r.ok) throw new Error(`part ${n}: ${r.status} ${await r.text()}`);
    }
    await fh.close();
    await post({ action: "done", id: s.id });
    console.log(`${name} [${s.mode}] ${(size / 1048576).toFixed(0)}MB ${parts} parts ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
  console.log(`\n${base}${link}`);
  await db.$disconnect();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
