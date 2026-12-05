import { db } from "./db";
import { logEvent } from "./flow";

/**
 * DEC-038 ② 말하는 영상 · 대본 읽기. The words the customer reads for one scene: the narration,
 * or (a scene made from their own earlier words) the quote. Empty → nothing to read there.
 */
export const readLine = (s: { narration: string; originalQuote: string | null }) => (s.narration.trim() || s.originalQuote?.trim() || "").trim();

/** Every scene with words has an approved (ok) recording. */
export async function readingComplete(projectId: string) {
  const sc = await db.scenario.findFirst({
    where: { projectId, status: "approved" },
    orderBy: { version: "desc" },
    include: { scenes: { include: { assets: { where: { kind: "narration", status: "ok" }, select: { id: true } } } } },
  });
  if (!sc) return false;
  const need = sc.scenes.filter((s) => readLine(s));
  return need.length > 0 && need.every((s) => s.assets.length > 0);
}

/** [다 읽었어요]: the reading is done; the pictures (backgrounds + person card) go on to be shown. */
export async function finishReading(projectId: string) {
  if (!(await readingComplete(projectId))) return false;
  const n = await db.project.updateMany({ where: { id: projectId, status: "reading" }, data: { readingOkAt: new Date(), status: "collecting_assets", stage: 8 } });
  if (!n.count) return false;
  await logEvent(projectId, "reading_done");
  const { maybeReady } = await import("./collect");
  await maybeReady(projectId);
  return true;
}
