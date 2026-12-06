import { NextResponse, type NextRequest } from "next/server";
import { currentAccount, startDraft } from "@/lib/customer";
import { asKind, CHOICE_COOKIE } from "@/lib/price";

/**
 * DEC-039: a service button on the first screen. DEC-042 D4: the kind only — no sec means the 3-minute length
 * (asLength falls back to LENGTHS[0]); the length is asked after the story (scenario_length). Logged in → the story and its payment are made now
 * and the payment page opens. Not yet → the choice is kept (a day) and the login page opens; after the login,
 * start/actions.ts reads it and does the same.
 */
export async function GET(req: NextRequest) {
  const kind = asKind(req.nextUrl.searchParams.get("kind"));
  const sec = 180;
  // DEC-045: a new story opens at 1 대본 작성 (no payment first); one is still being written → /new asks first
  const account = await currentAccount();
  if (account) return NextResponse.redirect(new URL((await startDraft(account.id, kind)) ?? "/new", req.url), 303);
  const res = NextResponse.redirect(new URL("/start", req.url), 303);
  res.cookies.set(CHOICE_COOKIE, `${kind}:${sec}`, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 24 * 3600 });
  return res;
}
