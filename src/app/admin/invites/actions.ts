"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { isAdmin } from "@/lib/access";
import { createInvite } from "@/lib/invite";

async function requireAdmin() {
  if (!(await isAdmin())) redirect("/admin/login");
}

export type InviteState = { error?: string; ok?: string } | null;

export async function makeInvite(_prev: InviteState, formData: FormData): Promise<InviteState> {
  await requireAdmin();
  try {
    const inv = await createInvite(String(formData.get("name") ?? "").trim().slice(0, 60), String(formData.get("phone") ?? ""));
    refresh();
    return { ok: inv.id };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "만들지 못했어요." };
  }
}

export async function setInviteActive(id: string, active: boolean) {
  await requireAdmin();
  await db.invite.update({ where: { id }, data: { active } });
  refresh();
}
