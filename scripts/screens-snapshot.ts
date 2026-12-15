import { config } from "dotenv";
import path from "node:path";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";

/**
 * K01 keep baseline — writes the VISIBLE TEXT of every screen, so a run before and a run after a change can be diffed.
 *   npx tsx scripts/screens-snapshot.ts <base-url> <out-dir> [--ids <ids.json>]
 * Pages: /, /how, /price, /privacy, /start, /new and /my (logged in as the fixture account), and /p/<token> of
 * every story (--ids list, or every project in the local DB; the list is written to <out-dir>/ids.json).
 * Each story gets a NEW link (AccessLink row made directly, nothing is revoked). A story without a subject
 * participant has no link: it is listed in index.tsv as "skipped".
 * LOCAL only: refuses to run when the DB is production. Writes only to the local DB and <out-dir>.
 *
 * Normalization (narrow on purpose — only what changes between two runs of the same code):
 *   1. link tokens   /p/<token>, /i/<token>, /pay/child/<token>   -> <TOKEN>
 *   2. dates         2026-12-14, 12/14/2026, 2026. 12. 14., "12월 14일", "2026년 12월 14일", "Dec 14, 2026" -> <DATE>
 *   3. times         3:20 PM, 오후 3:20 (a bare 0:49 is a sample's length, content, so it stays) -> <TIME>
 *   4. clock counts  "3일 전", "23일 남았", "D-5", "3분 전"          -> <AGO> / <LEFT>  (see RULES below)
 * Numbers that are content (prices, minutes of video, counts of pictures) are NOT touched.
 */
config({ path: path.join(__dirname, "..", ".env"), quiet: true });
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "") || process.env.BLOB_READ_WRITE_TOKEN) {
  console.error("screens-snapshot: production settings found — refusing to run.");
  process.exit(1);
}
const FIXTURE_PHONE = "+15550100061";

const RULES: [RegExp, string][] = [
  [/\/(p|i)\/[A-Za-z0-9_-]{16,}/g, "/$1/<TOKEN>"],
  [/\/pay\/child\/[A-Za-z0-9_-]{16,}/g, "/pay/child/<TOKEN>"],
  [/\b\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?\b/g, "<DATE>"],
  [/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, "<DATE>"],
  [/\d{4}\s*년\s*\d{1,2}\s*월\s*\d{1,2}\s*일/g, "<DATE>"],
  [/\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.?/g, "<DATE>"],
  [/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}(?:, \d{4})?\b/g, "<DATE>"],
  [/\d{1,2}\s*월\s*\d{1,2}\s*일/g, "<DATE>"],
  [/(?:오전|오후)\s*\d{1,2}(?::\d{2})?(?:\s*시)?/g, "<TIME>"],
  [/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM|am|pm)\b/g, "<TIME>"],
  [/\d+\s*(?:일|시간|분|초)\s*전/g, "<AGO>"],
  [/\d+\s*(?:일|시간|분)\s*(?:남았|남음|뒤|후)/g, "<LEFT>"],
  [/\bD-\d+\b/g, "<LEFT>"],
];
const normalize = (s: string) => RULES.reduce((t, [re, to]) => t.replace(re, to), s);

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function visibleText(html: string): string {
  let h = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<[^>]+>/g, "\n");
  h = h.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENT[e.toLowerCase()] ?? m;
  });
  return h.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n") + "\n";
}

async function main() {
  const args = process.argv.slice(2);
  const idsAt = args.indexOf("--ids");
  const idsFile = idsAt >= 0 ? args[idsAt + 1] : undefined;
  const [base, out] = idsAt >= 0 ? args.filter((_, i) => i !== idsAt && i !== idsAt + 1) : args;
  if (!base || !out || (idsAt >= 0 && !idsFile)) throw new Error("usage: screens-snapshot.ts <base-url> <out-dir> [--ids <ids.json>]");
  if (existsSync(path.join(out, "index.tsv"))) throw new Error(`${out} already has a snapshot — pick a new folder (nothing is overwritten)`);

  const { db } = await import("../src/lib/db");
  const { hashToken, newToken, sign } = await import("../src/lib/tokens");
  const account = await db.account.findUnique({ where: { phone: FIXTURE_PHONE } });
  if (!account) throw new Error("no test account — run scripts/screens-fixtures.ts first");
  // same cookie as src/lib/customer.ts (COOKIE "sk_customer", value "<id>.<hmac of customer:<id>>")
  const cookie = `sk_customer=${account.id}.${sign(`customer:${account.id}`)}`;

  const ids: string[] = idsFile
    ? JSON.parse(await readFile(idsFile, "utf8"))
    : (await db.project.findMany({ select: { id: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((p) => p.id);
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "ids.json"), JSON.stringify(ids, null, 1) + "\n");

  const rows: string[] = ["name\turl\tstatus"];
  const shot = async (name: string, url: string, shownUrl: string, withCookie: boolean) => {
    let status = "ERR";
    let text = "";
    try {
      const r = await fetch(base + url, { headers: withCookie ? { cookie } : {}, redirect: "follow", signal: AbortSignal.timeout(120_000) });
      const final = new URL(r.url);
      status = String(r.status) + (final.pathname + final.search !== url ? ` -> ${normalize(final.pathname + final.search)}` : "");
      text = visibleText(await r.text());
    } catch (e) {
      text = `fetch failed: ${e instanceof Error ? e.message : e}\n`;
    }
    await writeFile(path.join(out, `${name}.txt`), normalize(text));
    rows.push(`${name}\t${shownUrl}\t${status}`);
    console.log(`${status.padEnd(8)} ${shownUrl}`);
  };

  const pages: [string, string, boolean][] = [
    ["home", "/", false], ["how", "/how", false], ["price", "/price", false], ["privacy", "/privacy", false], ["start", "/start", false],
    ["new", "/new", true], ["my", "/my", true],
  ];
  for (const [name, url, login] of pages) await shot(name, url, url, login);

  for (const id of ids) {
    const subject = await db.participant.findFirst({ where: { projectId: id, role: "subject" }, orderBy: { createdAt: "asc" }, select: { id: true } });
    if (!subject) {
      rows.push(`p_${id}\t/p/<TOKEN>\tskipped (no subject participant)`);
      console.log(`skipped  ${id} (no subject participant)`);
      continue;
    }
    const token = newToken();
    await db.accessLink.create({ data: { participantId: subject.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 2 * 3600 * 1000) } });
    await shot(`p_${id}`, `/p/${token}`, `/p/<TOKEN>`, false);
  }
  await writeFile(path.join(out, "index.tsv"), rows.join("\n") + "\n");
  console.log(`${rows.length - 1} rows -> ${out}`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
