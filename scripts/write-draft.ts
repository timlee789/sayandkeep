import "dotenv/config";
import { db } from "../src/lib/db";
import { generateDraft } from "../src/lib/draft";

/**
 * Test helper: write a draft for a project now (same as Tim's "지금 초안 쓰기"),
 * then print it with the automatic check results.  npm run draft -- C04 ["지시"]
 */
async function main() {
  const p = await db.project.findUniqueOrThrow({ where: { code: process.argv[2] ?? "" } });
  await generateDraft(p.id, { timNote: process.argv[3] });
  const d = await db.draft.findFirst({
    where: { projectId: p.id },
    orderBy: { version: "desc" },
    include: { paragraphs: { orderBy: { order: "asc" } } },
  });
  const after = await db.project.findUniqueOrThrow({ where: { id: p.id } });
  console.log(`${p.code} 초안 v${d?.version} · ${d?.status} · 시도 ${d?.attempts}번 · 프로젝트 ${after.status}`);
  for (const c of (d?.checks as { ok: boolean; name: string; detail: string }[]) ?? []) {
    console.log(`  ${c.ok ? "✓" : "✗"} ${c.name}: ${c.detail}`);
  }
  console.log(`\n# ${d?.title}`);
  for (const x of d?.paragraphs ?? []) console.log(`${x.heading ? `\n## ${x.heading}\n` : ""}${x.text}`);
}

main().finally(() => db.$disconnect());
