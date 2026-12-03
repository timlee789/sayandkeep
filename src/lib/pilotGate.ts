/**
 * Pilot gate (2026-12-03). Until real SMS and payment are connected, the public
 * site is open only to people Tim gives the pilot code to.
 * - PILOT_CODE set (Vercel): every page asks for the code once; the browser then keeps a cookie for a year.
 * - Not set (Mac development): no gate.
 * Used by src/proxy.ts and the /pilot page (src/lib/pilot.ts is the pilot report, a different thing), so only Web Crypto (no node: imports).
 */
export const PILOT_COOKIE = "sk_pilot";
export const PILOT_DAYS = 365;

export const pilotCode = () => (process.env.PILOT_CODE ?? "").trim();

/** Codes are compared without spaces, dashes or case: seniors type them by hand. */
export const normalizeCode = (s: string) => s.replace(/[\s-]/g, "").toLowerCase();

/** The cookie holds a hash of the code, so changing PILOT_CODE signs everyone out. */
export async function pilotCookieValue(): Promise<string> {
  const data = new TextEncoder().encode(`pilot:${normalizeCode(pilotCode())}:${process.env.SESSION_SECRET ?? ""}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Only same-site paths, so the gate cannot be used to send people elsewhere. */
export const safeNext = (next: unknown) => (typeof next === "string" && next.startsWith("/") && !next.startsWith("//") ? next : "/");
