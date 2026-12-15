import { NextResponse, type NextRequest } from "next/server";
import { currentAccount, startDraft } from "@/lib/customer";
import { asKind, CHOICE_COOKIE } from "@/lib/price";
import { serviceOf, voiceFor } from "@/lib/services";
import { startsWithKeep } from "@/lib/keep/choose";

/**
 * DEC-039: a service button on the first screen. DEC-042 D4: the kind only — no sec means the 3-minute length
 * (asLength falls back to LENGTHS[0]); the length is asked after the story (scenario_length). Logged in → the story and its payment are made now
 * and the payment page opens. Not yet → the choice is kept (a day) and the login page opens; after the login,
 * start/actions.ts reads it and does the same.
 */
export async function GET(req: NextRequest) {
  // Tim 2026-12-11: the main page's menu sends ?service=…&voice=… (the old cards sent ?kind=…)
  // Tim 2026-12-14: the picture video and the talking video start from a kept story (the keep start does its own login)
  if (startsWithKeep(req.nextUrl.searchParams.get("service"), req.nextUrl.searchParams.get("kind"))) return NextResponse.redirect(new URL("/api/keep/start", req.url), 303);
  const service = serviceOf(req.nextUrl.searchParams.get("service"));
  const kind = asKind(service?.kind ?? req.nextUrl.searchParams.get("kind"));
  const voice = service ? voiceFor(service, req.nextUrl.searchParams.get("voice")) : null; // no narrator in 2 말하는 영상
  const sec = 180;
  // DEC-045: a new story opens at 1 대본 작성 (no payment first); one is still being written → /new asks first
  const account = await currentAccount();
  if (account) return NextResponse.redirect(new URL((await startDraft(account.id, kind, service?.id)) ?? (service ? `/new?service=${service.id}` : "/new"), req.url), 303);
  const res = NextResponse.redirect(new URL("/start", req.url), 303);
  res.cookies.set(CHOICE_COOKIE, [kind, sec, service?.id ?? "", voice ?? ""].join(":"), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 24 * 3600 });
  return res;
}
