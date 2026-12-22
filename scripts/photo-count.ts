import "./workerEnv"; // must stay first: loads .env.worker before the DB client
import { db } from "../src/lib/db";
import { PHOTO_KEEP_DAYS } from "../src/lib/hours";

/**
 * How many customer photos the 7-day rule (DEC-062, lib/photoGone.ts) deletes on its first run. Reads only: every query
 * is in one READ ONLY transaction, no file is opened, and only codes and counts are printed. Run: npx tsx scripts/photo-count.ts
 */
async function main() {
  console.log(`DB: ${/neon|vercel/i.test(process.env.DATABASE_URL ?? "") ? "운영" : "개발"} (읽기만)`);
  const rows = await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return tx.project.findMany({
      where: { erasedAt: null, videoKind: { not: "clips" }, status: { in: ["delivered", "done"] } },
      orderBy: { createdAt: "asc" },
      select: {
        code: true, status: true, deliveredAt: true, videoKind: true, talkCardPath: true, account: { select: { isTest: true } },
        showings: { where: { mime: { startsWith: "image/" } }, select: { id: true } },
        texts: { where: { kind: "video_ready", status: "due" }, select: { id: true } },
        aiJobs: { where: { step: { notIn: ["done", "failed"] } }, select: { id: true } },
        scenarios: { select: { scenes: { select: { assets: { where: { status: { not: "gone" }, OR: [{ kind: "visual", source: "customer", tool: "background_photo" }, { kind: "card" }] }, select: { kind: true } } } } } },
      },
    });
  }, { timeout: 30_000 });
  const total: Record<string, number> = {};
  for (const p of rows) {
    const assets = p.scenarios.flatMap((s) => s.scenes.flatMap((x) => x.assets));
    const cards = assets.filter((a) => a.kind === "card").length;
    const photos = p.showings.length + assets.length - cards;
    const when = !p.deliveredAt ? "완성 날짜 없음" : p.texts.length ? "완성 문자 아직 안 보냄" : Date.now() - p.deliveredAt.getTime() >= PHOTO_KEEP_DAYS * 86400_000 ? "바로 지움" : "아직 7일 안 됨";
    total[when] = (total[when] ?? 0) + photos;
    console.log(`${p.code} ${p.videoKind} ${p.status} ${p.account?.isTest ? "시험" : "손님/계정 없음"} | ${when} ${p.deliveredAt?.toISOString().slice(0, 10) ?? ""} | 사진 ${photos}장, 사람 카드 ${cards}장${p.aiJobs.length ? " | 일하는 중" : ""}`);
  }
  console.log(`완성 이야기 ${rows.length}개, 사진 합계 ${JSON.stringify(total)}`);
}
main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message.slice(0, 300) : "error"); process.exit(1); });
