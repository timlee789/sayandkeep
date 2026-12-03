"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PILOT_COOKIE, PILOT_DAYS, normalizeCode, pilotCode, pilotCookieValue, safeNext } from "@/lib/pilotGate";

export async function enterPilot(formData: FormData) {
  const next = safeNext(formData.get("next"));
  const code = pilotCode();
  if (!code) redirect(next);
  const typed = normalizeCode(String(formData.get("code") ?? ""));
  if (!typed || typed !== normalizeCode(code)) {
    redirect(`/pilot?wrong=1${next === "/" ? "" : `&next=${encodeURIComponent(next)}`}`);
  }
  (await cookies()).set(PILOT_COOKIE, await pilotCookieValue(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: PILOT_DAYS * 24 * 3600,
  });
  redirect(next);
}
