import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/access";
import { CSV_COLUMNS, pilotRows } from "@/lib/pilot";

/** Pilot numbers as CSV (opens in Numbers/Excel; paste into the vault log). */
export async function GET(request: Request) {
  if (!(await isAdmin())) return new NextResponse("Not found", { status: 404 });
  const all = new URL(request.url).searchParams.get("all") === "1";
  const rows = await pilotRows(!all);
  const cell = (v: string | number | null) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.split('"').join('""')}"` : s;
  };
  const csv = [CSV_COLUMNS.map(([h]) => h), ...rows.map((r) => CSV_COLUMNS.map(([, f]) => f(r)))]
    .map((line) => line.map(cell).join(","))
    .join("\n");
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse("﻿" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="sayandkeep-pilot-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
