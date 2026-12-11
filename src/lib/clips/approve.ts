import { db } from "../db";
import { logEvent } from "../flow";
import { latestPlan, planSec, type Plan } from "./common";
import { clipsPrice } from "../price";
import { addExtra } from "../extras";

/**
 * The edit is approved (the customer's [이대로 좋아요], or 48 h without an answer) → the music-only video is made
 * (DEC-052). Its own file: the customer's server actions use it, and tick.ts would bring the worker's media code
 * into the web build.
 */
export async function approveEdit(projectId: string, by: "customer" | "time") {
  // taps the customer never sent ([고친 대로 다시 만들기] not pressed) do not hold the approval back
  await db.editPlan.updateMany({ where: { projectId, status: "pending" }, data: { status: "replaced" } });
  const row = await latestPlan(projectId);
  if (!row || row.status !== "shown") return false;
  await db.$transaction([
    db.editPlan.update({ where: { id: row.id }, data: { status: "approved" } }),
    // DEC-052: straight to the finished video with music only; the voice is the customer's choice after it
    db.project.update({ where: { id: projectId }, data: { status: "final_making", editOkAt: new Date() } }),
  ]);
  await logEvent(projectId, "edit_approved", { version: row.version, by });
  // DEC-054: the length is set now — the minutes past what was paid (3 at the start) are added (charged at the end, DEC-043)
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { paidSec: true } });
  const now = clipsPrice(planSec(row.json as Plan));
  const paid = clipsPrice(p.paidSec ?? 0);
  if (now.cents > paid.cents) {
    await addExtra(projectId, now.cents - paid.cents, "length", { clips: true, sec: Math.round(planSec(row.json as Plan)), min: now.min, paidMin: paid.min });
    await db.project.update({ where: { id: projectId }, data: { paidSec: now.sec } });
  }
  return true;
}
