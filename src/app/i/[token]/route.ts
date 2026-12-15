import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { homeFor, setCustomerCookie } from "@/lib/customer";
import { isPreview, openInvite } from "@/lib/invite";
import { PILOT_COOKIE, PILOT_DAYS, pilotCode, pilotCookieValue } from "@/lib/pilotGate";

/** Tim 2026-12-12: a pilot customer's own link → logged in on this phone (and past the pilot code), then home. */
export async function GET(request: Request, ctx: RouteContext<"/i/[token]">) {
  if (isPreview(request.headers.get("user-agent"))) return NextResponse.redirect(new URL("/", request.url)); // not the guest: no login, not counted
  const { token } = await ctx.params;
  const inv = await openInvite(token);
  if (!inv) return NextResponse.redirect(new URL("/i/off", request.url));
  await setCustomerCookie(inv.accountId);
  if (pilotCode()) {
    (await cookies()).set(PILOT_COOKIE, await pilotCookieValue(), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: PILOT_DAYS * 24 * 3600,
    });
  }
  // first time: the main page with the three services; otherwise where they have something to do
  const stories = await db.project.count({ where: { accountId: inv.accountId } });
  const to = stories ? await homeFor(inv.accountId) : "/?home=1";
  return NextResponse.redirect(new URL(to, request.url));
}
