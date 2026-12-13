"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/flow";

/** [우리 부모님도 만들고 싶어요] on /r/<code>: counted for the pilot numbers. */
export async function familyWants(code: string) {
  if (/^[a-z0-9]{6,12}$/.test(code)) {
    const project = await db.project.findFirst({ where: { id: { endsWith: code } }, select: { id: true } });
    if (project) await logEvent(project.id, "family_wants");
  }
  redirect(`/r/${encodeURIComponent(code)}?ok=1`);
}
