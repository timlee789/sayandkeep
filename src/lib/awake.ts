type Lock = { released?: boolean; release: () => Promise<void> };
type Nav = { wakeLock?: { request: (t: "screen") => Promise<Lock> } };
type Doc = { visibilityState: string; addEventListener: (t: "visibilitychange", f: () => void) => void; removeEventListener: (t: "visibilitychange", f: () => void) => void };

/**
 * Tim 2026-12-16: the phone's screen must not go dark while a customer records (like a YouTube video playing).
 * Call it first thing in the tap: iPhones allow it only there, not after the microphone question is answered.
 * The phone takes the lock away when another app is opened, so it is asked for again on the way back, and every
 * few seconds when it was refused. A phone that cannot do it records as before. Returns the way to let go.
 */
export function keepAwake(nav: Nav = navigator as unknown as Nav, doc: Doc = document, every = 5000): () => void {
  const can = nav.wakeLock;
  if (!can) return () => {};
  let lock: Lock | null = null;
  let asking = false;
  let over = false;
  const ask = () => {
    if (over || asking || doc.visibilityState !== "visible" || (lock && !lock.released)) return;
    asking = true;
    can
      .request("screen")
      .then((l) => {
        if (over) void l.release().catch(() => null);
        else lock = l;
      })
      .catch(() => null)
      .finally(() => (asking = false));
  };
  ask();
  doc.addEventListener("visibilitychange", ask);
  const timer = setInterval(ask, every);
  return () => {
    if (over) return;
    over = true;
    clearInterval(timer);
    doc.removeEventListener("visibilitychange", ask);
    void lock?.release().catch(() => null);
    lock = null;
  };
}
