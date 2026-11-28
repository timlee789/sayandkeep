import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { DEFAULT_CARDS, DEFAULT_OPENING, DEFAULT_SCOPE_PROMPTS } from "../src/lib/scope";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

async function main() {
  const exists = await db.guideTemplate.findFirst({ where: { caseType: "my-story" } });
  if (exists) return console.log("기본 틀이 이미 있습니다.");
  await db.guideTemplate.create({
    data: {
      name: "내 이야기 (기본)",
      caseType: "my-story",
      opening: DEFAULT_OPENING,
      scopePrompts: DEFAULT_SCOPE_PROMPTS,
      cards: DEFAULT_CARDS,
      groupingHint: "고객이 말한 순서와 덩어리를 따른다. 시간순으로 억지로 바꾸지 않는다.",
      tone: "존댓말. 쉬운 말. 한두 문장.",
      showHint: "종이 사진이나 편지는 휴대폰으로 찍어서 올리셔도 좋아요.",
    },
  });
  console.log("기본 틀 ‘내 이야기’를 넣었습니다.");
}

main().finally(() => db.$disconnect());
