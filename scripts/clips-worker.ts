import { config } from "dotenv";
import path from "node:path";

/**
 * DEC-050 ③ 영상 편집 — a worker for LOCAL tests only: it loads .env (the development DB and disk files) and
 * NEVER .env.worker, and it runs only the ③ part (no AI picture jobs, no texts, no relay to the PC).
 *   npx tsx scripts/clips-worker.ts
 * The production worker (scripts/worker.ts, launchd) runs clipsTick together with everything else.
 */
config({ path: path.join(__dirname, "..", ".env"), quiet: true });
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "") || process.env.BLOB_READ_WRITE_TOKEN) {
  console.error("clips-worker: production settings found — refusing to run.");
  process.exit(1);
}

async function main() {
  const { clipsTick } = await import("../src/lib/clips/tick");
  const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
  log("③ 시험 일꾼 시작 (개발 DB)");
  for (;;) {
    try {
      await clipsTick(log);
    } catch (e) {
      log(`오류: ${e instanceof Error ? e.message : e}`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}
void main();
