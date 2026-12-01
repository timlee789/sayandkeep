import "dotenv/config";
import { db } from "../src/lib/db";

/**
 * Make or change a coupon for a church or group (DEC-020: 20% off = $39).
 *   npm run coupon -- HAPPY-2027 "행복대학" 20 50     (code, group, % off, how many times; leave out the last for no limit)
 *   npm run coupon -- HAPPY-2027 off                 (switch it off)
 */
async function main() {
  const [codeIn, org, pct, uses] = process.argv.slice(2);
  if (!codeIn) throw new Error('npm run coupon -- CODE "단체 이름" 20 [횟수]');
  const code = codeIn.trim().toUpperCase();
  if (org === "off") {
    await db.coupon.update({ where: { code }, data: { active: false } });
    console.log(`${code}: 꺼짐`);
    return;
  }
  const percentOff = Math.min(100, Math.max(0, Number(pct ?? 20)));
  const usesLeft = uses ? Number(uses) : null;
  const c = await db.coupon.upsert({
    where: { code },
    update: { org: org ?? "", percentOff, usesLeft, active: true },
    create: { code, org: org ?? "", percentOff, usesLeft },
  });
  console.log(`${c.code}: ${c.org} ${c.percentOff}% 할인, 남은 횟수 ${c.usesLeft ?? "제한 없음"}`);
}
main().then(() => process.exit(0));
