import { db } from "./db";
import { macHealth } from "./macHealth";
import { relayAlive } from "./relay";
import { onVercel } from "./where";
import { typecastReady } from "./typecast";

/**
 * Is the Mac able to do AI work right now? (방법 A)
 * On the Mac the relay heartbeat file is read directly. On Vercel there is no Work drive,
 * so the Mac worker writes a beat to the DB (every ~10 s while it is awake, lib/rhythm) and Vercel reads that.
 * A page that finds an old beat rings the bell and notes when (askedForBeat); lib/macHealth says what it means.
 */
const BEAT_ID = "mac";
const ASKED_ID = "asked"; // the same table: when the site first rang without an answer

/** Worker: write "I am alive, and this is what I see of the relay". */
export async function writeBeat() {
  const relayOk = await relayAlive();
  const typecastOk = typecastReady();
  const at = new Date();
  await db.workerBeat.upsert({ where: { id: BEAT_ID }, create: { id: BEAT_ID, at, relayOk, typecastOk }, update: { at, relayOk, typecastOk } });
}

export async function beats(): Promise<{ beat: Date | null; asked: Date | null; row: { relayOk: boolean; typecastOk: boolean } | null }> {
  const rows = await db.workerBeat.findMany({ where: { id: { in: [BEAT_ID, ASKED_ID] } } });
  const row = rows.find((r) => r.id === BEAT_ID) ?? null;
  return { beat: row?.at ?? null, asked: rows.find((r) => r.id === ASKED_ID)?.at ?? null, row };
}

/** The site rang for a sign of life. Only the first ring without an answer is kept. */
export async function askedForBeat({ beat, asked }: { beat: Date | null; asked: Date | null }, now = new Date()) {
  if (asked && (!beat || asked > beat)) return;
  await db.workerBeat.upsert({ where: { id: ASKED_ID }, create: { id: ASKED_ID, at: now, relayOk: false }, update: { at: now } });
}

/** quiet: it does not answer, but not for long enough to call Tim. */
export type MacState = { worker: boolean | null; quiet: boolean; relay: boolean; seenAt: Date | null; typecast: boolean };

/** worker: null when this code runs on the Mac itself (no worker needed to see the relay). */
export async function macState(): Promise<MacState> {
  if (!onVercel()) return { worker: null, quiet: false, relay: await relayAlive(), seenAt: null, typecast: typecastReady() };
  const { beat, asked, row: b } = await beats();
  const health = macHealth(beat, asked);
  const fresh = health === "ok";
  // typecast: the worker's last word, even when it is off for a moment (the narration waits for it)
  return { worker: fresh, quiet: health === "quiet", relay: fresh && !!b?.relayOk, seenAt: beat, typecast: !!b?.typecastOk };
}

/** What to do when the relay is off: it runs from launchd now (2026-12-03), not from Terminal. */
export const RELAY_FIX = "Mac에서 중계 자동 시작(launchd com.tim.claude_relay)을 확인해 주세요. ~/ClaudeRelay/start_relay.command는 누르지 마세요 (중계가 2개가 됨)";
export const WORKER_FIX = "Mac 일꾼(launchd com.sayandkeep.worker)을 확인해 주세요. Mac이 꺼져 있거나 잠들었을 수 있어요";
