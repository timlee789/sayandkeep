import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { hashToken } from "./tokens";

/**
 * Tim 2026-12-12: "Google 포토에서 가져오기" for ③ 영상 편집 — the phone's own picker cannot reach Google Photos
 * on an iPhone (the files never reach the page), so the customer picks inside Google Photos through Google's
 * Photos Picker API and the server copies the picked files into R2.
 *   1. /api/google-photos/start?t=<story link> → Google sign-in (scope photospicker.mediaitems.readonly, no refresh token)
 *   2. /api/google-photos/callback → the access token + a picker session, kept in an encrypted cookie for this story
 *   3. the upload screen opens the picker (Google Photos app or web), polls the session, then copies file by file
 *      (/api/p/<token>/google).
 * GOOGLE_PHOTOS_CLIENT_ID / GOOGLE_PHOTOS_CLIENT_SECRET — the OAuth web client Tim made (Google Cloud project SayAndKeep).
 * GOOGLE_PHOTOS_OPEN=all shows the button to every customer; otherwise only on a phone that opened the page once
 * with ?gphotos=on (Google lets only the app's test users sign in until the app is verified).
 */
export const GP_SCOPE = "https://www.googleapis.com/auth/photospicker.mediaitems.readonly";
export const GP_COOKIE = "sk_gp";
export const GP_STATE_COOKIE = "sk_gp_state";
const API = "https://photospicker.googleapis.com/v1";

export const gpConfigured = () => Boolean(process.env.GOOGLE_PHOTOS_CLIENT_ID && process.env.GOOGLE_PHOTOS_CLIENT_SECRET && process.env.SESSION_SECRET);
/** "off" — not set up · "test" — only phones that turned it on · "all" — every customer */
export const gpMode = (): "off" | "test" | "all" => (!gpConfigured() ? "off" : process.env.GOOGLE_PHOTOS_OPEN === "all" ? "all" : "test");

const ORIGINS = ["https://www.sayandkeep.com", "https://sayandkeep.com", "http://localhost:3000"];
/** The callback address registered in Google Cloud for the host the customer is on. */
export function redirectUri(req: Request) {
  const h = req.headers;
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origin = `${proto}://${host}`;
  return `${ORIGINS.includes(origin) ? origin : ORIGINS[0]}/api/google-photos/callback`;
}

// --- the cookie (AES-256-GCM with a key from SESSION_SECRET) ---------------------------------------
const key = () => createHash("sha256").update(`google-photos:${process.env.SESSION_SECRET ?? ""}`).digest();
export function seal(data: object) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(data), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}
export function open<T>(value: string | undefined): T | null {
  if (!value) return null;
  try {
    const raw = Buffer.from(value, "base64url");
    const d = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8")) as T;
  } catch {
    return null;
  }
}
export type GpState = { n: string; t: string; exp: number };
/** st = hash of the story link it belongs to; at = access token; sid = picker session */
export type GpSession = { st: string; at: string; exp: number; sid: string; uri: string };
export function sessionFor(cookieValue: string | undefined, storyToken: string) {
  const s = open<GpSession>(cookieValue);
  return s && s.st === hashToken(storyToken) && s.exp > Date.now() ? s : null;
}

// --- Google -------------------------------------------------------------------------------------------
export function authUrl(redirect: string, state: string) {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", process.env.GOOGLE_PHOTOS_CLIENT_ID!);
  u.searchParams.set("redirect_uri", redirect);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", GP_SCOPE);
  u.searchParams.set("access_type", "online");
  u.searchParams.set("prompt", "select_account");
  u.searchParams.set("state", state);
  return u.toString();
}

export async function exchangeCode(code: string, redirect: string) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_PHOTOS_CLIENT_ID!,
      client_secret: process.env.GOOGLE_PHOTOS_CLIENT_SECRET!,
      redirect_uri: redirect,
      grant_type: "authorization_code",
    }),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; scope?: string; error?: string };
  if (!r.ok || !j.access_token) throw new Error(`token ${r.status} ${j.error ?? ""}`);
  if (!String(j.scope ?? "").includes("photospicker")) throw new Error("scope not granted");
  return { at: j.access_token, exp: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 60) * 1000 };
}

async function call<T>(at: string, path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  if (!r.ok) throw new Error(`photospicker ${path.split("?")[0]} ${r.status} ${(await r.text().catch(() => "")).slice(0, 200)}`);
  return (r.status === 204 ? {} : await r.json()) as T;
}

export type PickerSession = { id: string; pickerUri: string; mediaItemsSet?: boolean; pollingConfig?: { pollInterval?: string; timeoutIn?: string }; expireTime?: string };
export const newPickerSession = (at: string, maxItems: number) =>
  call<PickerSession>(at, "/sessions", { method: "POST", body: JSON.stringify({ pickingConfig: { maxItemCount: String(Math.max(1, maxItems)) } }) });
export const getPickerSession = (at: string, sid: string) => call<PickerSession>(at, `/sessions/${encodeURIComponent(sid)}`);
export const endPickerSession = (at: string, sid: string) => call(at, `/sessions/${encodeURIComponent(sid)}`, { method: "DELETE" }).catch(() => ({}));

export type PickedItem = {
  id: string;
  createTime?: string;
  type?: "PHOTO" | "VIDEO" | "TYPE_UNSPECIFIED";
  mediaFile?: { baseUrl?: string; mimeType?: string; filename?: string; mediaFileMetadata?: { videoMetadata?: { processingStatus?: string } } };
};
export async function pickedItems(at: string, sid: string) {
  const all: PickedItem[] = [];
  let page = "";
  for (let i = 0; i < 20; i++) {
    const q = new URLSearchParams({ sessionId: sid, pageSize: "100" });
    if (page) q.set("pageToken", page);
    const r = await call<{ mediaItems?: PickedItem[]; nextPageToken?: string }>(at, `/mediaItems?${q}`);
    all.push(...(r.mediaItems ?? []));
    if (!r.nextPageToken) break;
    page = r.nextPageToken;
  }
  return all;
}

/** "5s" → 5000 */
export const secondsMs = (s: string | undefined, fallback: number) => (s && /^\d+(\.\d+)?s$/.test(s) ? Math.round(parseFloat(s) * 1000) : fallback);
