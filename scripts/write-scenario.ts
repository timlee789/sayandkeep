import "dotenv/config";
import { db } from "../src/lib/db";
import { generateScenario, METHOD_LABEL, SOUND_LABEL, type Method } from "../src/lib/scenario";

/**
 * Test helper: make the video scenario now (same as Tim's "지금 시나리오 만들기")
 * and print the scenes with the check results.  npm run scenario -- C04 ["지시"]
 */
async function main() {
  const p = await db.project.findUniqueOrThrow({ where: { code: process.argv[2] ?? "" } });
  await generateScenario(p.id, { timNote: process.argv[3] });
  const sc = await db.scenario.findFirst({
    where: { projectId: p.id },
    orderBy: { version: "desc" },
    include: { scenes: { orderBy: { order: "asc" } } },
  });
  const after = await db.project.findUniqueOrThrow({ where: { id: p.id } });
  const total = sc?.scenes.reduce((n, s) => n + s.durationSec, 0) ?? 0;
  console.log(`${p.code} 시나리오 v${sc?.version} · ${sc?.status} · 시도 ${sc?.attempts}번 · ${total}초 · 프로젝트 ${after.status}`);
  for (const c of (sc?.checks as { ok: boolean; name: string; detail: string }[]) ?? []) {
    console.log(`  ${c.ok ? "✓" : "✗"} ${c.name}: ${c.detail}`);
  }
  for (const [i, s] of (sc?.scenes ?? []).entries()) {
    console.log(`\n장면 ${i + 1} · ${s.durationSec}초 · ${SOUND_LABEL[s.sound]} · ${METHOD_LABEL[s.method as Method]}`);
    console.log(`  보일 것: ${s.visual}`);
    console.log(`  들릴 말: ${s.sound === "original" ? `(실제 목소리) ${s.originalQuote}` : s.narration || "—"}`);
  }
}

main().finally(() => db.$disconnect());
