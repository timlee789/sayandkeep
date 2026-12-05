import { db } from "./db";
import { readLine } from "./reading";

/**
 * DEC-042 D2 (설계 2-3): the customer reads the script in blocks of about 30 seconds, not scene by scene
 * (a 3-minute ② video had 36 scenes → 144 taps; in blocks it is 6 blocks → 18). A block is the same unit
 * as the talking video's takes (TALK_TAKE_SEC 30, at most TALK_TAKE_MAX_SEC 50): scenes are added in order
 * until the block is 30 seconds, or the next scene would take it past 50.
 * The Mac worker later cuts each block recording into the scenes in it (lib/ownVoice.ts), so the
 * lip-sync and the edit still get one narration file per scene, as before.
 */
export const BLOCK_SEC = 30;
export const BLOCK_MAX_SEC = 50;
/** Older speakers read about 4.5 syllables a second. */
export const readSec = (text: string) => text.replace(/\s/g, "").length / 4.5;

export type ReadBlock = { no: number; sceneIds: string[]; lines: { sceneId: string; order: number; text: string }[]; text: string; sec: number };

export type BlockRec = { id: string; match: number | null; transcript: string | null; block: unknown; blockNo: number | null; createdAt: Date };
type SceneLike = { id: string; order: number; narration: string; originalQuote: string | null };

/** Group the scenes to read (in order) into blocks. */
export function readBlocks(scenes: SceneLike[]): ReadBlock[] {
  const out: ReadBlock[] = [];
  let cur: ReadBlock | null = null;
  const lines = scenes.map((s) => ({ sceneId: s.id, order: s.order, text: readLine(s) })).filter((x) => x.text);
  for (const [k, l] of lines.entries()) {
    const sec = readSec(l.text);
    if (!cur) cur = { no: out.length + 1, sceneIds: [], lines: [], text: "", sec: 0 };
    cur.sceneIds.push(l.sceneId);
    cur.lines.push(l);
    cur.sec += sec;
    const next = lines[k + 1];
    if (!next || cur.sec >= BLOCK_SEC || cur.sec + readSec(next.text) > BLOCK_MAX_SEC) {
      cur.text = cur.lines.map((x) => x.text).join(" ");
      cur.sec = Math.round(cur.sec);
      out.push(cur);
      cur = null;
    }
  }
  return out;
}

export type BlockInfo = { sceneIds: string[]; text: string; words?: { w: string; s: number; e: number }[] | null };
export const blockInfo = (v: unknown) => (v && typeof v === "object" && Array.isArray((v as BlockInfo).sceneIds) ? (v as BlockInfo) : null);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The blocks the customer still has to read for a project: every scene with words that has no approved
 * narration yet (all of them for 다시 읽기; for 처음 녹음 그대로, only the scenes the first recording
 * could not give). The set does not change while the customer reads (block recordings are kept apart,
 * kind "block", until the worker cuts them), so the block numbers stay the same.
 * With each block: its latest recording (kind "block", ok) if it has one.
 */
export async function blocksFor(projectId: string): Promise<{ scenes: { id: string }[]; blocks: (ReadBlock & { rec: BlockRec | null })[] }> {
  const sc = await db.scenario.findFirst({
    where: { projectId, status: "approved" },
    orderBy: { version: "desc" },
    include: {
      scenes: {
        orderBy: { order: "asc" },
        include: { assets: { where: { kind: { in: ["narration", "block"] }, status: "ok" }, orderBy: { createdAt: "desc" } } },
      },
    },
  });
  if (!sc) return { scenes: [], blocks: [] };
  const need = sc.scenes.filter((s) => readLine(s) && !s.assets.some((a) => a.kind === "narration"));
  const blocks = readBlocks(need).map((b) => {
    const first = sc.scenes.find((s) => s.id === b.sceneIds[0])!;
    const rec = first.assets.find((a) => a.kind === "block" && a.blockNo === b.no && same(blockInfo(a.block)?.sceneIds ?? [], b.sceneIds)) ?? null;
    return { ...b, rec };
  });
  return { scenes: sc.scenes, blocks };
}
