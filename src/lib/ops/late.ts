import { db } from "../db";
import { pushOnce } from "../notify";
import { nyClock, nyDate } from "./day";

/** The Mac worker saw this day's finished report and told Tim (tick.ts). The date goes last. */
export const REPORT_NOTICE = "ops-report:";

const LATE_AT = "09:00";
const TRIES = 3; // the site looks only once a day

/**
 * AI 운영실: the report is written on the Mac, so a Mac that is off or a closed Claude app cannot say so. The site asks
 * once a day (/api/cron/ops-check) whether the worker has marked today's report, and tells Tim when it has not.
 * Silent until there has been a first report. True when the warning was sent now.
 */
export async function opsLate(now: Date): Promise<boolean> {
  if (nyClock(now) < LATE_AT) return false;
  const today = nyDate(now);
  if (await db.notice.findUnique({ where: { key: REPORT_NOTICE + today } })) return false;
  if (!(await db.notice.findFirst({ where: { key: { startsWith: REPORT_NOTICE } } }))) return false;
  for (let i = 0; i < TRIES; i++)
    if (await pushOnce(`ops-late:${today}`, "⚠️ 아침 보고가 안 나왔어요", "Mac이 켜져 있고 Claude 앱이 열려 있는지 봐 주세요.", { urgent: true, again: true })) return true;
  return false;
}
