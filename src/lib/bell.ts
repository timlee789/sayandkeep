import { createHash } from "node:crypto";
import { onVercel } from "./where";

/**
 * The doorbell (Tim 2026-12-22): the site rings when it wrote something the Mac worker may have to do, so the worker
 * does not have to ask the DB all day (lib/rhythm). It goes over ntfy, like the alerts on Tim's phone, but on a
 * topic of its own, and says only "1": no name, no story code. A ring is a hint, never the work itself: that is in the DB.
 */
const NTFY = "https://ntfy.sh";
export const RING_GAP_MS = 4 * 60_000; // per server: ntfy takes 250 messages a day. Shorter than the worker stays awake
const WAITING_GAP_MS = 30_000;

/** Both sides make the same topic from NTFY_TOPIC, so there is no second secret to set. */
export const bellTopic = (topic = (process.env.NTFY_TOPIC ?? "").trim()) => (topic ? createHash("sha256").update(`sayandkeep-bell:${topic}`).digest("hex").slice(0, 40) : "");

const SILENT = new Set(["WorkerBeat", "Notice"]);
const WRITES = /^(create|update|upsert|delete)/;
/** Which writes ring: all but the two tables that carry no work, so a new kind of work cannot forget to ring. */
export const ringsBell = (model: string | undefined, operation: string) => !!model && WRITES.test(operation) && !SILENT.has(model);

async function post(): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    const r = await fetch(`${NTFY}/${bellTopic()}`, { method: "POST", body: "1", signal: AbortSignal.timeout(5000) }).catch((e: unknown) => ({ ok: false, status: String(e) }));
    if (r.ok) return true;
    console.error(`bell: ntfy did not take the ring (${r.status})`); // the topic is a secret: never in the log
    if (i === 0) await new Promise((w) => setTimeout(w, 1000));
  }
  return false;
}

/** waiting: somebody waits and the worker did not answer yet. True: this ring, or one just before it, is out. Never throws. */
export function makeRinger(send: () => Promise<boolean>) {
  let last = -Infinity;
  return async ({ now = Date.now(), waiting = false }: { now?: number; waiting?: boolean } = {}) => {
    if (now - last <= (waiting ? WAITING_GAP_MS : RING_GAP_MS)) return true;
    const before = last;
    last = now;
    const sent = await send().catch(() => false);
    if (!sent && last === now) last = before; // the next write tries again
    return sent;
  };
}
const ringer = makeRinger(post);

/** From the site only: on the Mac the worker is the one who listens. */
export async function ringBell(o: { waiting?: boolean } = {}) {
  return onVercel() && !!bellTopic() && (await ringer(o));
}

type Options = { server?: string; retryMs?: number; silentMs?: number };

/** Mac worker: keep one line open and call onRing for every ring. Rings missed while the line was down come after it is back. */
export function listenBell(topic: string, onRing: () => void, { server = NTFY, retryMs = 5000, silentMs = 150_000 }: Options = {}) {
  let up = false;
  let stopped = !topic;
  let heardAt = 0; // seconds
  let line: AbortController | null = null;

  async function once() {
    const ac = (line = new AbortController());
    let quiet: NodeJS.Timeout | undefined;
    // ntfy says "keepalive" every 45 s or so: a line silent for longer is dead, whatever the socket says
    const heard = () => {
      heardAt = Math.floor(Date.now() / 1000);
      clearTimeout(quiet);
      quiet = setTimeout(() => ac.abort(), silentMs);
    };
    quiet = setTimeout(() => ac.abort(), silentMs);
    try {
      const r = await fetch(`${server}/${topic}/json${heardAt ? `?since=${heardAt}` : ""}`, { signal: ac.signal });
      if (!r.ok || !r.body) return;
      const text = new TextDecoder();
      let rest = "";
      for await (const part of r.body as unknown as AsyncIterable<Uint8Array>) {
        rest += text.decode(part, { stream: true });
        const lines = rest.split("\n");
        rest = lines.pop()!;
        for (const l of lines) {
          if (!l.trim()) continue;
          const { event } = JSON.parse(l) as { event?: string };
          heard();
          up = true;
          if (event === "message") onRing();
        }
      }
    } finally {
      clearTimeout(quiet);
      up = false;
    }
  }

  void (async () => {
    while (!stopped) {
      await once().catch(() => {});
      if (!stopped) await new Promise((r) => setTimeout(r, retryMs));
    }
  })();

  return {
    listening: () => up,
    stop: () => {
      stopped = true;
      up = false;
      line?.abort();
    },
  };
}
