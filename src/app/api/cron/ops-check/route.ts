import { connection, NextResponse } from "next/server";
import { checkMacAlive } from "@/lib/notify";
import { opsLate } from "@/lib/ops/late";

/**
 * Vercel Cron (vercel.json), once a day after 9 in the morning: the Mac cannot report that it is off, so the site looks.
 * No secret is asked for: it shows nothing, and each of the two alerts is sent once (pushOnce), however often it is opened.
 */
export async function GET() {
  await connection(); // at request time, never made once at build
  await checkMacAlive();
  await opsLate(new Date());
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
