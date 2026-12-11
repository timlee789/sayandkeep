import { db } from "./db";
import { relayAlive } from "./relay";
import { onVercel } from "./where";
import { typecastReady } from "./typecast";

/**
 * Is the Mac able to do AI work right now? (방법 A)
 * On the Mac the relay heartbeat file is read directly. On Vercel there is no Work drive,
 * so the Mac worker writes a beat to the DB (every ~10 s) and Vercel reads that.
 */
const BEAT_ID = "mac";
const WORKER_STALE_SEC = 60;

/** Worker: write "I am alive, and this is what I see of the relay". */
export async function writeBeat() {
  const relayOk = await relayAlive();
  const typecastOk = typecastReady();
  const at = new Date();
  await db.workerBeat.upsert({ where: { id: BEAT_ID }, create: { id: BEAT_ID, at, relayOk, typecastOk }, update: { at, relayOk, typecastOk } });
}

export type MacState = { worker: boolean | null; relay: boolean; seenAt: Date | null; typecast: boolean };

/** worker: null when this code runs on the Mac itself (no worker needed to see the relay). */
export async function macState(): Promise<MacState> {
  if (!onVercel()) return { worker: null, relay: await relayAlive(), seenAt: null, typecast: typecastReady() };
  const b = await db.workerBeat.findUnique({ where: { id: BEAT_ID } });
  const fresh = !!b && Date.now() - b.at.getTime() < WORKER_STALE_SEC * 1000;
  // typecast: the worker's last word, even when it is off for a moment (the narration waits for it)
  return { worker: fresh, relay: fresh && !!b?.relayOk, seenAt: b?.at ?? null, typecast: !!b?.typecastOk };
}

/** What to do when the relay is off: it runs from launchd now (2026-12-03), not from Terminal. */
export const RELAY_FIX = "Mac에서 중계 자동 시작(launchd com.tim.claude_relay)을 확인해 주세요. ~/ClaudeRelay/start_relay.command는 누르지 마세요 (중계가 2개가 됨)";
export const WORKER_FIX = "Mac 일꾼(launchd com.sayandkeep.worker)을 확인해 주세요. Mac이 꺼져 있거나 잠들었을 수 있어요";
