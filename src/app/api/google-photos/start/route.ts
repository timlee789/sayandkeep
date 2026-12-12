import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { resolveToken } from "@/lib/access";
import { GP_STATE_COOKIE, authUrl, gpConfigured, redirectUri, seal } from "@/lib/googlePhotos";

/** Tim 2026-12-12: [Google 포토에서 가져오기] → Google sign-in for this story (see lib/googlePhotos.ts). */
export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  const found = t ? await resolveToken(t) : null;
  if (!gpConfigured() || !found || found.participant.role !== "subject" || found.project.videoKind !== "clips" || found.project.status !== "clips_upload")
    return NextResponse.json({ error: "지금은 Google 포토에서 가져올 수 없어요." }, { status: 400 });
  const n = randomBytes(16).toString("base64url");
  const res = NextResponse.redirect(authUrl(redirectUri(req), n));
  res.cookies.set(GP_STATE_COOKIE, seal({ n, t, exp: Date.now() + 15 * 60 * 1000 }), {
    httpOnly: true,
    secure: !redirectUri(req).startsWith("http://"),
    sameSite: "lax",
    path: "/api/google-photos",
    maxAge: 15 * 60,
  });
  return res;
}
