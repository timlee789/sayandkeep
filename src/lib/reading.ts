import { db } from "./db";
import { logEvent } from "./flow";

/**
 * DEC-038 ② 말하는 영상 · 대본 읽기, and DEC-042 D2 (① 제가 다시 읽을게요 too). The words the customer reads
 * for one scene: the narration, or (a scene made from their own earlier words) the quote. Empty → nothing to read.
 */
export const readLine = (s: { narration: string; originalQuote: string | null }) => (s.narration.trim() || s.originalQuote?.trim() || "").trim();

/** Every 30-second block has an approved recording (DEC-042 D2: blocks, not scenes). */
export async function readingComplete(projectId: string) {
  const { blocksFor } = await import("./readBlocks");
  const { scenes, blocks } = await blocksFor(projectId);
  return scenes.length > 0 && blocks.every((b) => b.rec);
}

/**
 * [다 읽었어요]: the reading is done. The block recordings go to the Mac worker to be cut per scene
 * ("voice_cutting", lib/ownVoice.ts), then the pictures (backgrounds + person card) are shown.
 */
export async function finishReading(projectId: string) {
  const { blocksFor } = await import("./readBlocks");
  const { scenes, blocks } = await blocksFor(projectId);
  if (!scenes.length || blocks.some((b) => !b.rec)) return false;
  const cut = blocks.length > 0;
  const n = await db.project.updateMany({
    where: { id: projectId, status: "reading" },
    data: cut ? { status: "voice_cutting", stage: 8 } : { readingOkAt: new Date(), status: "collecting_assets", stage: 8 },
  });
  if (!n.count) return false;
  await logEvent(projectId, "reading_done", { blocks: blocks.length });
  if (!cut) {
    const { maybeReady } = await import("./collect");
    await maybeReady(projectId);
  }
  return true;
}
