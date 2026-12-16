import { NextResponse, type NextRequest } from "next/server";
import { currentAccount, startDraft } from "@/lib/customer";
import { asKind, CHOICE_COOKIE } from "@/lib/price";
import { serviceOf, voiceFor } from "@/lib/services";
import { asVideoChoice } from "@/lib/keep/choose";
import { videoEntry } from "@/lib/keep/pick";
import { KEEP_COOKIE } from "@/lib/keep/story";

/**
 * DEC-039: a service button on the first screen. DEC-042 D4: the kind only — no sec means the 3-minute length
 * (asLength falls back to LENGTHS[0]); the length is asked after the story (scenario_length). Logged in → the story and its payment are made now
 * and the payment page opens. Not yet → the choice is kept (a day) and the login page opens; after the login,
 * start/actions.ts reads it and does the same.
 */
export async function GET(req: NextRequest) {
  // Tim 2026-12-11: the main page's menu sends ?service=…&voice=… (the old cards sent ?kind=…)
  const service = serviceOf(req.nextUrl.searchParams.get("service"));
  const kind = asKind(service?.kind ?? req.nextUrl.searchParams.get("kind"));
  const voice = service ? voiceFor(service, req.nextUrl.searchParams.get("voice")) : null; // no narrator in 2 말하는 영상
  const sec = 180;
  // DEC-045: a new story opens at 1 대본 작성 (no payment first); one is still being written → /new asks first
  const account = await currentAccount();
  // Tim 2026-12-15: the picture video and the talking video are made from a kept story → the recording, or that video's list of stories
  const video = asVideoChoice(req.nextUrl.searchParams.get("service"), req.nextUrl.searchParams.get("kind"));
  if (account && video) return NextResponse.redirect(new URL(await videoEntry(account.id, video), req.url), 303);
  if (account) return NextResponse.redirect(new URL((await startDraft(account.id, kind, service?.id)) ?? (service ? `/new?service=${service.id}` : "/new"), req.url), 303);
  const res = NextResponse.redirect(new URL("/start", req.url), 303);
  res.cookies.set(CHOICE_COOKIE, [kind, sec, service?.id ?? "", voice ?? ""].join(":"), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 24 * 3600 });
  res.cookies.delete(KEEP_COOKIE); // last choice wins: an earlier 이야기 저장하기 wish is dropped
  return res;
}
