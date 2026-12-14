import { NextResponse, type NextRequest } from "next/server";
import { settleSession, verifyWebhook } from "@/lib/stripe";

/** Stripe → checkout.session.completed: the payment is marked paid even if the customer closed the page. */
export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (!verifyWebhook(raw, request.headers.get("stripe-signature"))) return NextResponse.json({ error: "bad signature" }, { status: 400 });
  const event = JSON.parse(raw) as { type: string; data: { object: { id: string } } };
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    await settleSession(event.data.object.id);
  }
  return NextResponse.json({ received: true });
}
