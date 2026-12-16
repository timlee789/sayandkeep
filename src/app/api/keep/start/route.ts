import { NextResponse, type NextRequest } from "next/server";
import { currentAccount } from "@/lib/customer";
import { CHOICE_COOKIE } from "@/lib/price";
import { asVideoChoice } from "@/lib/keep/choose";
import { videoPath } from "@/lib/keep/pick";
import { KEEP_COOKIE, resumeKeep, startKeep, startNewKeep } from "@/lib/keep/story";

/**
 * The fourth card's [시작하기] (a plain link). Logged in → the story being told, or a new one, or "/keep?full=1" when the
 * month is used up. Not yet → the wish is kept (20 minutes, and an earlier video choice is dropped) and the login page opens; start/actions.ts reads it after the login.
 * ?for=story|talk (Tim 2026-12-15, from /video): the video this story is for, remembered on the story; month used up →
 * back to that video's list, which says so and still offers the kept stories.
 * &new=1: a new story even when another is in progress. &id=…: go on with that one (Tim 2026-12-16).
 */
export async function GET(req: NextRequest) {
  const want = asVideoChoice(req.nextUrl.searchParams.get("for"));
  const account = await currentAccount();
  if (account) {
    const id = req.nextUrl.searchParams.get("id");
    const going = id ? await resumeKeep(account.id, id, want) : null;
    const isNew = req.nextUrl.searchParams.get("new") === "1";
    const r = going ? { link: going } : isNew ? await startNewKeep(account.id, want) : await startKeep(account.id, undefined, want);
    const res = NextResponse.redirect(new URL("link" in r ? r.link : want ? videoPath(want) : "/keep?full=1", req.url), 303);
    res.cookies.delete(KEEP_COOKIE); // no stale wish is left behind
    return res;
  }
  const res = NextResponse.redirect(new URL("/start", req.url), 303);
  // last choice wins: this card now, so an earlier video choice is dropped; the wish lasts 20 minutes
  res.cookies.set(KEEP_COOKIE, want ?? "1", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 20 * 60 });
  res.cookies.delete(CHOICE_COOKIE);
  return res;
}
