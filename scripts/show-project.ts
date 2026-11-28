import "dotenv/config";
import { db } from "../src/lib/db";

/** Test helper: print a project's stage, AI checks and stage-4 requests.  npm run show -- C03 */

async function main() {
  const p = await db.project.findUniqueOrThrow({
    where: { code: process.argv[2] ?? "C01" },
    include: {
      jobs: { orderBy: { createdAt: "asc" } },
      followUps: { orderBy: { createdAt: "asc" } },
      showings: true,
      tellings: { orderBy: { createdAt: "asc" } },
      drafts: { orderBy: { version: "asc" }, include: { paragraphs: { orderBy: { order: "asc" } }, comments: true } },
    },
  });
  console.log(`${p.code} · ${p.stage}단계 · ${p.status}`);
  for (const j of p.jobs.filter((j) => j.type === "check")) {
    console.log(`  check: ${j.status} ${j.model ?? ""} in=${j.inputTokens ?? "-"} out=${j.outputTokens ?? "-"} ${j.error ?? ""}`);
  }
  for (const f of p.followUps) {
    console.log(`  [${f.round}] ${f.kind}/${f.source} ${f.status}: ${f.text}${f.answer ? ` → ${f.answer}` : ""}`);
  }
  for (const s of p.showings) console.log(`  photo ${s.originalName}: family=${s.familyOk} public=${s.publicOk} note=${s.note ?? ""}`);
  for (const t of p.tellings) console.log(`  telling${t.excluded ? " (뺌)" : ""}: ${(t.text ?? "").slice(0, 90)}`);
  console.log(`  남은 수정 ${p.revisionsLeft}번`);
  for (const j of p.jobs.filter((j) => j.type === "draft" || j.type === "revise")) {
    console.log(`  ${j.type}: ${j.status} in=${j.inputTokens ?? "-"} out=${j.outputTokens ?? "-"} ${j.error ?? ""}`);
  }
  for (const d of p.drafts) {
    const bad = ((d.checks as { ok: boolean; name: string }[]) ?? []).filter((c) => !c.ok).map((c) => c.name);
    console.log(`  초안 v${d.version} ${d.status}${bad.length ? ` 검사 실패: ${bad.join(", ")}` : ""}`);
    for (const c of d.comments) console.log(`    의견 [${c.kind ?? "-"} / ${c.status}] ${c.text}`);
  }
  const last = p.drafts.at(-1);
  for (const x of last?.paragraphs ?? []) console.log(`    ${x.changed ? "*" : " "} ${x.text}`);
}

main().finally(() => db.$disconnect());
