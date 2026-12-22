import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "../db";
import { isRemoteDb } from "../keep/store";
import { pushOnce } from "../notify";
import { WORK } from "../relay";
import { nyClock, nyDate } from "./day";
import { REPORT_NOTICE } from "./late";
import { opsDaily } from "./numbers";

/**
 * AI 운영실 (design 4, DEC-058), on the Mac worker, once a minute:
 *   1. from 06:30 the numbers of the day go to the Work drive, once a day (a Mac that comes on late still writes them)
 *   2. a Claude scheduled task writes the morning report from them into the vault; when it is finished, Tim's phone says so
 * It runs while the worker rests too, so it asks the DB only when there is something to do (told: already announced).
 * Nothing here writes to the report or to a customer.
 */
const NUMBERS_AT = "06:30";
const PROJECT = "10_Projects/5_SayAndKeep";
const REPORTS = "60_Vault/YouTubeStudioBiz/06_운영/보고";

const told = new Set<string>(); // drive + day

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

/** What it did, for the worker's log. `root` (another drive) and `make` are for the tests. */
export async function opsTick(now: Date, o: { root?: string; make?: typeof opsDaily } = {}): Promise<string[]> {
  // a development worker must not write over the real day's numbers
  if (!o.root && !isRemoteDb(process.env.DATABASE_URL)) return [];
  const root = o.root ?? WORK();
  const date = nyDate(now);
  const news = await tellReport(root, date);
  const wrote = nyClock(now) >= NUMBERS_AT && (await writeNumbers(root, date, () => (o.make ?? opsDaily)(now)));
  return [...(news ? [news] : []), ...(wrote ? [`오늘의 숫자 ${date}`] : [])];
}

async function writeNumbers(root: string, date: string, make: () => Promise<unknown>) {
  const dir = path.join(root, PROJECT, "_ops/daily");
  const file = path.join(dir, `${date}.json`);
  if (await exists(file)) return false;
  await access(path.join(root, PROJECT)); // the drive is not there: say so, do not make the folders up
  const text = JSON.stringify(await make(), null, 2);
  await mkdir(dir, { recursive: true });
  const part = `${file}.part`;
  try {
    await writeFile(part, text);
    await rename(part, file); // the reader never sees half a file
  } finally {
    await rm(part, { force: true });
  }
  return true;
}

async function tellReport(root: string, date: string) {
  const key = REPORT_NOTICE + date;
  if (told.has(root + date)) return null;
  const text = await readFile(path.join(root, REPORTS, `${date}.md`), "utf8").catch(() => "");
  const todo = reportTodo(text, date);
  if (todo === null) return null;
  if (await db.notice.findUnique({ where: { key } })) {
    told.add(root + date);
    return null;
  }
  const sent = await pushOnce(key, "아침 보고", todo ? `할 일 ${todo}개` : "오늘은 할 일이 없어요", { again: true });
  return sent ? `아침 보고 알림 (할 일 ${todo}개)` : "아침 보고 알림을 보내지 못함 — 1분 뒤 다시";
}

/**
 * The number of to-dos of that day's finished report, from its front matter:
 *   type: "ops-report" · date: "<date>" · todo: <number> · done: true
 * null for anything else: the skill writes `done: true` with the whole file, so a report cut off half way is not announced.
 */
export function reportTodo(text: string, date: string): number | null {
  const head = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text)?.[1];
  if (!head) return null;
  const is = new Map(head.split(/\r?\n/).map((line) => [line.slice(0, line.indexOf(":")).trim(), line.slice(line.indexOf(":") + 1).trim().replace(/^"(.*)"$/, "$1")]));
  const todo = is.get("todo") ?? "";
  return is.get("type") === "ops-report" && is.get("date") === date && is.get("done") === "true" && /^\d+$/.test(todo) ? Number(todo) : null;
}
