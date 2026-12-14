import { NextResponse, type NextRequest } from "next/server";
import { settleSession } from "@/lib/stripe";

/** Back from Stripe Checkout: settle it now (the webhook may come a little later) and go on with the story. */
export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("session_id") ?? "";
  let to: string | null = null;
  if (/^cs_[A-Za-z0-9_]+$/.test(id)) to = await settleSession(id).catch((e) => (console.error("stripe return", e), null));
  return NextResponse.redirect(new URL(to ?? "/my", request.url), 303);
}
