import { db } from "./db";

/**
 * Tim 2026-12-12: alerts on Tim's phone with ntfy (free app, no account). Tim subscribes to the topic in
 * NTFY_TOPIC (set on the Mac worker's .env.worker and on Vercel). No topic → nothing is sent.
 * The topic name is the only key: anyone who knows it can read the alerts, so they carry
 * the story code (C01…) and what to do, never a name, phone number or story text.
 */
const NTFY = "https://ntfy.sh";
const SITE = () => (process.env.SITE_URL ?? "https://sayandkeep.com").replace(/\/$/, "");

export const ntfyTopic = () => (process.env.NTFY_TOPIC ?? "").trim();

export async function pushPhone(title: string, message: string, opts: { click?: string; urgent?: boolean } = {}) {
  const topic = ntfyTopic();
  if (!topic) return false;
  try {
    const r = await fetch(NTFY, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic,
        title: `SayAndKeep · ${title}`,
        message,
        priority: opts.urgent ? 5 : 4,
        click: opts.click ?? `${SITE()}/admin`,
      }),
      signal: AbortSignal.timeout(8000),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * Send once per key (kept in the Notice table). The key is kept even when the push did not get through; with `again`
 * it is not, so that the caller's next try sends it.
 */
export async function pushOnce(key: string, title: string, message: string, opts: { click?: string; urgent?: boolean; again?: boolean } = {}) {
  if (!ntfyTopic()) return false;
  try {
    await db.notice.create({ data: { key } });
  } catch {
    return false; // already sent
  }
  const sent = await pushPhone(title, message, opts);
  if (!sent && opts.again) await db.notice.deleteMany({ where: { key } });
  return sent;
}

export const MAC_DOWN_MIN = 10;

/**
 * Called on Vercel when a page is opened (admin board, a customer's story): the Mac worker writes a beat
 * every ~10 s; none for MAC_DOWN_MIN minutes → one alert for this outage. Nobody opening a page → no check,
 * but then nobody is waiting either. Never throws.
 */
export async function checkMacAlive() {
  try {
    if (!ntfyTopic() || !process.env.VERCEL) return;
    const b = await db.workerBeat.findUnique({ where: { id: "mac" } });
    if (!b || Date.now() - b.at.getTime() < MAC_DOWN_MIN * 60_000) return;
    await pushOnce(
      `mac-down:${b.at.toISOString()}`,
      "⚠️ Mac 일꾼이 멈췄어요",
      `${Math.round((Date.now() - b.at.getTime()) / 60_000)}분째 소식이 없어요. Mac이 꺼졌거나 잠들었을 수 있어요. 손님 영상이 만들어지지 않아요.`,
      { urgent: true },
    );
  } catch {
    /* an alert must never break a page */
  }
}
