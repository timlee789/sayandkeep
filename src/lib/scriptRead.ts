import { db } from "./db";
import { readSec } from "./readBlocks";

/**
 * Tim 2026-12-06 (7-step 3 대본 녹음 · [내 목소리]): "결정된 대본은 다시 한번 보여주고 고객이 녹음을 할 수 있도록".
 * The decided script is shown in a popup in parts and the customer reads one part at a time, before paying.
 * A part is a paragraph; a long paragraph is split at sentence ends into pieces of about 30 seconds.
 * The readings (ScriptRead) are cut per scene by the Mac worker after the scenes are made (lib/ownVoice.ts).
 */
export type ScriptPart = { no: number; text: string; sec: number };

const PART_SEC = 30;
const PART_MAX_SEC = 45;
const sentences = (t: string) => t.split(/(?<=[.!?。…])\s+/).map((x) => x.trim()).filter(Boolean);

export function readParts(paragraphs: string[]): ScriptPart[] {
  const out: string[] = [];
  for (const p of paragraphs.map((x) => x.trim()).filter(Boolean)) {
    if (readSec(p) <= PART_MAX_SEC) {
      out.push(p);
      continue;
    }
    // pieces of about the same length (a 50-second paragraph → 25 + 25, not 30 + 20)
    const target = readSec(p) / Math.max(2, Math.round(readSec(p) / PART_SEC));
    let cur = "";
    for (const s of sentences(p)) {
      if (cur && readSec(cur) + readSec(s) / 2 > target) {
        out.push(cur);
        cur = "";
      }
      cur = cur ? `${cur} ${s}` : s;
    }
    // a short tail goes with the piece before it
    if (cur && readSec(cur) < 8 && out.length) out[out.length - 1] += ` ${cur}`;
    else if (cur) out.push(cur);
  }
  return out.map((text, i) => ({ no: i + 1, text, sec: Math.round(readSec(text)) }));
}

export type PartRead = { id: string; createdAt: Date };

/** The decided script in parts, each with its reading (only when the words are the ones read). */
export async function scriptParts(projectId: string): Promise<(ScriptPart & { read: PartRead | null })[]> {
  const [draft, reads] = await Promise.all([
    db.draft.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } }),
    db.scriptRead.findMany({ where: { projectId, status: "ok" }, orderBy: { createdAt: "desc" } }),
  ]);
  return readParts(draft?.paragraphs.map((p) => p.text) ?? []).map((p) => {
    const r = reads.find((x) => x.no === p.no && x.text === p.text);
    return { ...p, read: r ? { id: r.id, createdAt: r.createdAt } : null };
  });
}

/** Every part of the decided script has a reading. */
export async function scriptReadDone(projectId: string) {
  const parts = await scriptParts(projectId);
  return parts.length > 0 && parts.every((p) => p.read);
}
