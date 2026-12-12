import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { resolveToken } from "@/lib/access";
import { db } from "@/lib/db";
import { hashToken } from "@/lib/tokens";
import { CLIP_MAX_FILES } from "@/lib/clips/common";
import { GP_COOKIE, GP_STATE_COOKIE, exchangeCode, newPickerSession, open, redirectUri, seal, type GpState } from "@/lib/googlePhotos";

/**
 * Tim 2026-12-12: Google sends the customer back here. The token and a new picker session go into an encrypted
 * cookie for this story; the upload screen (?gp=1) then opens Google Photos and waits for the pick.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const jar = await cookies();
  const st = open<GpState>(jar.get(GP_STATE_COOKIE)?.value);
  const home = new URL(redirectUri(req)).origin;
  const back = (t: string, q: string) => {
    const res = NextResponse.redirect(`${home}/p/${encodeURIComponent(t)}?${q}`);
    res.cookies.delete({ name: GP_STATE_COOKIE, path: "/api/google-photos" });
    return res;
  };
  if (!st || st.exp < Date.now() || st.n !== u.searchParams.get("state")) return NextResponse.redirect(`${home}/`);
  if (u.searchParams.get("error") || !u.searchParams.get("code")) return back(st.t, "gp=no");
  const found = await resolveToken(st.t);
  if (!found || found.project.videoKind !== "clips" || found.project.status !== "clips_upload") return back(st.t, "gp=no");
  try {
    const { at, exp } = await exchangeCode(u.searchParams.get("code")!, redirectUri(req));
    const have = await db.clip.count({ where: { projectId: found.project.id, status: { notIn: ["removed"] } } });
    const s = await newPickerSession(at, CLIP_MAX_FILES - have);
    const res = back(st.t, "gp=1");
    res.cookies.set(GP_COOKIE, seal({ st: hashToken(st.t), at, exp, sid: s.id, uri: s.pickerUri }), {
      httpOnly: true,
      secure: home.startsWith("https://"),
      sameSite: "lax",
      path: "/",
      maxAge: Math.max(60, Math.floor((exp - Date.now()) / 1000)),
    });
    return res;
  } catch (e) {
    console.error(`[google photos] sign-in failed project=${found.project.id} ${(e as Error).message?.slice(0, 200)}`);
    return back(st.t, "gp=fail");
  }
}
