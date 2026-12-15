import { NextResponse, type NextRequest } from "next/server";
import { currentAccount } from "@/lib/customer";
import { CHOICE_COOKIE } from "@/lib/price";
import { KEEP_COOKIE, startKeep } from "@/lib/keep/story";

/**
 * The fourth card's [시작하기] (a plain link). Logged in → the story being told, or a new one, or "/keep?full=1" when the
 * month is used up. Not yet → the wish is kept (20 minutes, and an earlier video choice is dropped) and the login page opens; start/actions.ts reads it after the login.
 */
export async function GET(req: NextRequest) {
  const account = await currentAccount();
  if (account) {
    const r = await startKeep(account.id);
    const res = NextResponse.redirect(new URL("link" in r ? r.link : "/keep?full=1", req.url), 303);
    res.cookies.delete(KEEP_COOKIE); // no stale wish is left behind
    return res;
  }
  const res = NextResponse.redirect(new URL("/start", req.url), 303);
  // last choice wins: this card now, so an earlier video choice is dropped; the wish lasts 20 minutes
  res.cookies.set(KEEP_COOKIE, "1", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 20 * 60 });
  res.cookies.delete(CHOICE_COOKIE);
  return res;
}
