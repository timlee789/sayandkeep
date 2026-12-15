import { createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { db } from "./db";
import { logEvent } from "./flow";

/**
 * Tim 2026-12-14: real payments through Stripe Checkout (Stripe's own page: card, Apple Pay, Google Pay).
 * Set on Vercel: STRIPE_SECRET_KEY (sk_live_… or sk_test_…) and STRIPE_WEBHOOK_SECRET (whsec_…, the endpoint
 * https://sayandkeep.com/api/stripe/webhook with the event checkout.session.completed).
 * Without STRIPE_SECRET_KEY the old test checkout page stays (nothing is charged).
 *
 * Payment.providerRef: the Checkout Session id (cs_…) while open, then the PaymentIntent id (pi_…) once paid.
 * The card is kept with Stripe (never here) so the extra fixes can be charged at the end (chargeSaved).
 */
export const stripeOn = () => Boolean(process.env.STRIPE_SECRET_KEY);
const SITE = () => (process.env.SITE_URL ?? "https://sayandkeep.com").replace(/\/$/, "");

/** Stripe's form encoding: nested keys as a[b][0][c]=… */
function form(obj: Record<string, unknown>, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") form(v as Record<string, unknown>, key, out);
    else out.append(key, String(v));
  }
  return out;
}

async function api<T = Record<string, unknown>>(method: "GET" | "POST", path: string, body?: Record<string, unknown>, idem?: string): Promise<T> {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(idem ? { "Idempotency-Key": idem } : {}),
    },
    body: body ? form(body) : undefined,
    cache: "no-store",
  });
  const json = (await res.json()) as T & { error?: { message?: string; code?: string; type?: string } };
  if (!res.ok) {
    console.error("stripe", path, res.status, json.error?.type, json.error?.code, json.error?.message);
    const e = new Error(json.error?.message ?? `stripe ${res.status}`) as Error & { code?: string };
    e.code = json.error?.code;
    throw e;
  }
  return json;
}

const NAME: Record<string, string> = {
  story: "SayAndKeep 영상 한 편",
  extras: "SayAndKeep 추가 고치기",
  upgrade: "SayAndKeep 영상 길이 늘리기",
  long: "SayAndKeep 긴 이야기",
  clips: "SayAndKeep 움직이는 장면 더",
};

/** +15555550142 → 15555550142@pay.sayandkeep.com (only so Stripe's page does not ask for an email). */
export const standInEmail = (phone: string) => `${phone.replace(/\D/g, "") || "customer"}@pay.sayandkeep.com`;

/** A Checkout page for one pending payment. Returns the URL to send the customer to. */
export async function checkoutUrl(paymentId: string, phone: string, cancelPath: string) {
  const pay = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
  const { paymentErased } = await import("./customer");
  if (await paymentErased(pay)) throw new Error("the story was erased");
  const session = await api<{ id: string; url: string }>(
    "POST",
    "checkout/sessions",
    {
      mode: "payment",
      client_reference_id: pay.id,
      metadata: { paymentId: pay.id },
      customer_creation: "always",
      // Tim 2026-12-14: no email box — Stripe needs one, so a stand-in made from the phone is given (shown greyed, no typing).
      // Stripe receipts do not reach it; the site and the text messages tell the customer instead.
      customer_email: standInEmail(phone),
      phone_number_collection: { enabled: false },
      // Tim 2026-12-14: no "save my info for faster checkout" (Link) box — it asked for a phone number again
      wallet_options: { link: { display: "never" } },
      line_items: { 0: { quantity: 1, price_data: { currency: "usd", unit_amount: pay.amountCents, product_data: { name: NAME[pay.kind] ?? NAME.story } } } },
      // the card stays with Stripe for the extra fixes charged at the end (DEC-043)
      payment_intent_data: { setup_future_usage: "off_session", metadata: { paymentId: pay.id, phone } },
      success_url: `${SITE()}/api/stripe/return?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE()}${cancelPath}`,
      locale: "ko",
    },
    `checkout:${pay.id}:${pay.amountCents}:${Math.floor(Date.now() / 600_000)}`,
  );
  await db.payment.update({ where: { id: pay.id }, data: { provider: "stripe", providerRef: session.id } });
  return session.url;
}

/** Close an open Checkout page (its story was erased). Never throws: a page already paid or expired answers with an error. */
export async function expireCheckout(sessionId: string): Promise<void> {
  if (!stripeOn() || !sessionId.startsWith("cs_")) return;
  await api("POST", `checkout/sessions/${encodeURIComponent(sessionId)}/expire`).catch(() => {}); // api() wrote the reason to the log
}

/** Where a customer goes whose money arrived for a story they erased (the sentence is on /my). */
const RECEIVED_ERASED = "/my?refund=1";

/**
 * Money for an erased story: recorded as received, and nothing else — no paidAt, no work. Tim refunds it by hand
 * (paid_after_erase → timAlert.ts). The webhook and the return page may come at once: one event.
 */
async function receivedForErased(pay: { id: string; projectId: string | null; addonFor: string | null; amountCents: number }, ref: string): Promise<string> {
  await db.$transaction(async (tx) => {
    const n = await tx.payment.updateMany({
      where: { id: pay.id, status: { notIn: ["paid", "refunded"] } },
      data: { status: "paid", method: "card", paidAt: new Date(), provider: "stripe", providerRef: ref },
    });
    if (n.count) await tx.event.create({ data: { projectId: (pay.projectId ?? pay.addonFor)!, type: "paid_after_erase", detail: { cents: pay.amountCents } } });
  });
  return RECEIVED_ERASED;
}

type Session = { id: string; payment_status: string; payment_intent: string | null; metadata?: { paymentId?: string }; amount_total: number | null };

/**
 * A finished Checkout (from the return page or the webhook, whichever is first): the payment is marked paid and the
 * story goes on — the same as the test checkout did. Returns where the customer goes next.
 */
export async function settleSession(sessionId: string): Promise<string | null> {
  const s = await api<Session>("GET", `checkout/sessions/${encodeURIComponent(sessionId)}`);
  const paymentId = s.metadata?.paymentId;
  if (!paymentId || s.payment_status !== "paid") return null;
  const pay = await db.payment.findUnique({ where: { id: paymentId } });
  if (!pay) return null;
  const { applyAddon, linkFor, markPaid, paymentErased } = await import("./customer");
  const ref = s.payment_intent ?? s.id;
  if (await paymentErased(pay)) {
    // refunded or paid before the erase: an old link opened again, nothing new arrived
    const known = pay.status === "refunded" || (pay.status === "paid" && !(await db.event.count({ where: { projectId: (pay.projectId ?? pay.addonFor)!, type: "paid_after_erase" } })));
    return known ? "/my" : receivedForErased(pay, ref);
  }
  if (pay.status !== "paid") {
    await db.payment.update({ where: { id: pay.id }, data: { provider: "stripe", providerRef: ref } });
    if (pay.kind === "extras") {
      await db.payment.update({ where: { id: pay.id }, data: { status: "paid", method: "card", paidAt: new Date() } });
      if (pay.addonFor) await logEvent(pay.addonFor, "extras_paid", { cents: pay.amountCents, provider: "stripe" });
    } else if (pay.kind !== "story") {
      const projectId = await applyAddon(pay.id, "card").catch(async (e) => {
        if (await paymentErased(pay)) return null; // erased this moment
        throw e;
      });
      if (!projectId) return receivedForErased(pay, ref);
      if (pay.kind === "long" || pay.kind === "upgrade") {
        const { afterLongPaid, startScenario } = await import("./story");
        if (await afterLongPaid(projectId)) after(() => startScenario(projectId));
      }
    } else {
      const next = await markPaid(pay.id, "card");
      return (await paymentErased(pay)) ? receivedForErased(pay, ref) : next; // erased this moment: markPaid left it alone
    }
  }
  const projectId = pay.projectId ?? pay.addonFor;
  return projectId ? linkFor(pay.accountId, projectId) : "/my";
}

/** Full refund of a paid Stripe payment (cancel before the making starts, DEC-039). */
export async function refund(pay: { id: string; provider: string; providerRef: string | null; amountCents: number }) {
  if (pay.provider !== "stripe" || !pay.providerRef?.startsWith("pi_") || pay.amountCents <= 0) return false;
  await api("POST", "refunds", { payment_intent: pay.providerRef, metadata: { paymentId: pay.id } }, `refund:${pay.id}`);
  return true;
}

/**
 * The extra fixes, charged at the end on the card kept at the first payment. A card that needs the customer
 * (3-D Secure, declined) is not charged: the payment stays pending and the customer pays it with a Checkout link.
 */
export async function chargeSaved(projectId: string, pay: { id: string; amountCents: number }) {
  const first = await db.payment.findFirst({ where: { projectId, kind: "story", status: "paid", provider: "stripe", providerRef: { startsWith: "pi_" } } });
  if (!first?.providerRef) return false;
  const pi = await api<{ customer: string | null; payment_method: string | null }>("GET", `payment_intents/${first.providerRef}`);
  if (!pi.customer || !pi.payment_method) return false;
  try {
    const done = await api<{ id: string; status: string }>(
      "POST",
      "payment_intents",
      {
        amount: pay.amountCents,
        currency: "usd",
        customer: pi.customer,
        payment_method: pi.payment_method,
        off_session: true,
        confirm: true,
        description: NAME.extras,
        metadata: { paymentId: pay.id },
      },
      `extras:${pay.id}`,
    );
    if (done.status !== "succeeded") return false;
    await db.payment.update({ where: { id: pay.id }, data: { status: "paid", method: "saved_card", provider: "stripe", providerRef: done.id, paidAt: new Date() } });
    return true;
  } catch (e) {
    await logEvent(projectId, "extras_charge_failed", { message: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    return false;
  }
}

/** Stripe-Signature check for the webhook (t=…,v1=…; 5 minutes of tolerance). */
export function verifyWebhook(raw: string, header: string | null) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET ?? "";
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((x) => x.split("=") as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const want = createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  return header
    .split(",")
    .filter((x) => x.startsWith("v1="))
    .some((x) => {
      const got = Buffer.from(x.slice(3));
      return got.length === want.length && timingSafeEqual(got, Buffer.from(want));
    });
}
