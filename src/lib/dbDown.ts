import { nyDate } from "./ops/day";

/**
 * The DB does not answer the worker. The other alerts are kept in the DB, so they are silent just then (2026-12-21: the
 * quota ran out and nobody knew for 13 hours). This one goes straight to the phone: once a day, at once for the quota,
 * after 3 minutes for anything else (a hiccup, the Mac's own network).
 */
const PATIENCE_MS = 3 * 60_000;

export function dbWatch(push: (title: string, message: string) => Promise<boolean>) {
  let since: number | null = null;
  let toldOn = "";
  return {
    ok: () => {
      since = null;
    },
    /** True when the alert went out now. */
    failed: async (error: string, now = Date.now()) => {
      since ??= now;
      const quota = /quota|\b53000\b/i.test(error);
      const today = nyDate(new Date(now));
      if (toldOn === today || (!quota && now - since < PATIENCE_MS)) return false;
      const sent = await push(
        "🚨 사이트가 멈췄어요",
        quota ? "데이터베이스(Neon) 사용 한도를 넘었어요. Neon의 Billing에서 요금제나 지출 한도를 올려 주세요." : "Mac 일꾼이 데이터베이스(Neon)에 연결하지 못해요. 사이트가 열리는지 봐 주세요.",
      );
      if (sent) toldOn = today;
      return sent;
    },
  };
}
