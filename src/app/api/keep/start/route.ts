import { NextResponse, type NextRequest } from "next/server";
import { currentAccount } from "@/lib/customer";
import { KEEP_COOKIE, startKeep } from "@/lib/keep/story";

/**
 * The fourth card's [시작하기] (a plain link). Logged in → the story being told, or a new one, or "/keep?full=1" when the
 * month is used up. Not yet → the wish is kept (a day) and the login page opens; start/actions.ts reads it after the login.
 */
export async function GET(req: NextRequest) {
  const account = await currentAccount();
  if (account) {
    const r = await startKeep(account.id);
    return NextResponse.redirect(new URL("link" in r ? r.link : "/keep?full=1", req.url), 303);
  }
  const res = NextResponse.redirect(new URL("/start", req.url), 303);
  res.cookies.set(KEEP_COOKIE, "1", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 24 * 3600 });
  return res;
}
