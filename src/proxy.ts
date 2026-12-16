import { NextResponse, type NextRequest } from "next/server";
import { PILOT_COOKIE, pilotCode, pilotCookieValue } from "@/lib/pilotGate";

/**
 * Pilot gate: pages need the pilot code cookie when PILOT_CODE is set.
 * Not gated (see matcher): /api (every route checks its own token or admin login),
 * /admin (own password), /p/<token> and /pay/child/<token> (secret links),
 * /pilot itself, /i/<token> (invite links), /f/<code> (the family link: the children have no pilot cookie), /privacy, /r/<code> (old YouTube description links → home), and static files
 * (public/: a story page opened from a text message, in a browser without the pilot cookie, shows the sample pictures and voices).
 */
export async function proxy(request: NextRequest) {
  if (!pilotCode()) return NextResponse.next();
  if (request.cookies.get(PILOT_COOKIE)?.value === (await pilotCookieValue())) return NextResponse.next();
  const url = request.nextUrl.clone();
  const next = request.nextUrl.pathname + request.nextUrl.search;
  url.pathname = "/pilot";
  url.search = next === "/" ? "" : `?next=${encodeURIComponent(next)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!api|admin|p/|i/|f/|pay/child/|pilot|privacy|r/|looks/|moods/|samples/|voices/|icon-|_next/static|_next/image|favicon.ico|apple-icon.png|manifest.webmanifest|robots.txt).*)"],
};
