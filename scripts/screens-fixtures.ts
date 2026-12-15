import { config } from "dotenv";
import path from "node:path";
import type { VideoKind } from "../src/lib/price";

/**
 * K01 keep baseline — LOCAL fixtures for the screen snapshot (development DB only).
 *   npx tsx scripts/screens-fixtures.ts
 * Makes (or finds again) the test account "화면비교 시험" (+15550100061) with one story per service
 * (story, talk, clips; made by the real startDraft) and six copies of the story one that only differ in status.
 * Safe to run again: nothing is made twice. The Mac worker uses the production DB, so these rows are never picked up.
 */
config({ path: path.join(__dirname, "..", ".env"), quiet: true });
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "") || process.env.BLOB_READ_WRITE_TOKEN) {
  console.error("screens-fixtures: production settings found — refusing to run.");
  process.exit(1);
}
export const FIXTURE_PHONE = "+15550100061";
export const FIXTURE_NAME = "화면비교 시험";
const SERVICES = ["story", "talk", "clips"] as const;
const COPY_STATUSES = ["hearing", "own_making", "polishing", "scenario_generating", "video_rendering", "hearing_failed"] as const;

async function main() {
  const { db } = await import("../src/lib/db");
  const { startDraft, createStory } = await import("../src/lib/customer");
  const { serviceOf } = await import("../src/lib/services");
  const account = await db.account.upsert({ where: { phone: FIXTURE_PHONE }, update: {}, create: { phone: FIXTURE_PHONE, name: FIXTURE_NAME } });
  const have = await db.project.findMany({ where: { accountId: account.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, service: true, status: true, paidAt: true } });
  const want = SERVICES.length + COPY_STATUSES.length;
  if (have.length === want) {
    // the six copies are paid and not put aside (a customer in these steps has paid; "stopped" would show the paused screen)
    for (const [i, status] of COPY_STATUSES.entries()) {
      await db.project.update({ where: { id: have[SERVICES.length + i].id }, data: { status, stoppedAt: null, paidAt: have[SERVICES.length + i].paidAt ?? new Date() } });
    }
    console.log("fixtures already there (copies set to paid, not stopped):");
    for (const p of await db.project.findMany({ where: { accountId: account.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, service: true, status: true } })) console.log(`  ${p.id}  ${p.service}  ${p.status}`);
    return;
  }
  if (have.length) throw new Error(`the test account has ${have.length} stories (expected 0 or ${want}) — stopping, nothing changed`);

  const made: { id: string; service: string; status: string }[] = [];
  for (const svc of SERVICES) {
    const link = await startDraft(account.id, serviceOf(svc)!.kind, svc);
    if (!link) throw new Error(`startDraft(${svc}) gave no story`);
    const p = await db.project.findFirstOrThrow({ where: { accountId: account.id, service: svc, stoppedAt: null }, orderBy: { createdAt: "desc" } });
    // put aside, so the next service can start (only one story is "being written" at a time)
    await db.project.update({ where: { id: p.id }, data: { stoppedAt: new Date() } });
    made.push({ id: p.id, service: svc, status: p.status });
  }
  const base = await db.project.findUniqueOrThrow({ where: { id: made[0].id } });
  for (const status of COPY_STATUSES) {
    const c = await createStory(account.id, { videoKind: base.videoKind as VideoKind, targetSec: base.targetSec });
    await db.project.update({
      where: { id: c.id },
      data: { service: base.service, steps7: true, look: base.look, layoutC: base.layoutC, status, stoppedAt: null, paidAt: new Date() },
    });
    made.push({ id: c.id, service: base.service ?? "story", status });
  }
  console.log("fixtures made:");
  for (const p of made) console.log(`  ${p.id}  ${p.service}  ${p.status}`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
