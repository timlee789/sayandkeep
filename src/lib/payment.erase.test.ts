import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as erase.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("payment.erase.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { db } from "./db";
import { applyAddon, createStory, markPaid, openStoryPayment } from "./customer";
import { eraseContent, eraseStory, eraseUnfinished } from "./erase";
import { checkoutUrl, settleSession } from "./stripe";

const dir = mkdtempSync(path.join(os.tmpdir(), "payment-erase-test-"));
process.env.UPLOAD_DIR = dir;
process.env.FILE_CACHE_DIR = path.join(dir, "_cache");
for (const k of ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_KEEP_ACCESS_KEY_ID", "R2_KEEP_SECRET_ACCESS_KEY", "BLOB_READ_WRITE_TOKEN", "VERCEL", "NTFY_TOPIC", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "ELEVENLABS_API_KEY", "TYPECAST_API_KEY"]) delete process.env[k];
// Stripe never hears of this: the key is not one, and every call out is answered here
process.env.STRIPE_SECRET_KEY = "test-not-a-key";
process.env.STRIPE_WEBHOOK_SECRET = "test-not-a-secret";
const calls: string[] = [];
let expireFails: false | "refused" | "silent" = false;
/** Open sessions: what Stripe says about each. */
const sessions = new Map<string, { payment_status: string; paymentId: string }>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init?: { method?: string }) => {
  const at = String(url).replace("https://api.stripe.com/v1/", "");
  if (at === String(url)) throw new Error(`unexpected call: ${url}`);
  calls.push(`${init?.method} ${at}`);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (at.endsWith("/expire")) {
    if (expireFails === "silent") return new Promise<Response>(() => {});
    return expireFails ? json({ error: { message: "no", type: "x" } }, 400) : json({});
  }
  const s = sessions.get(at.split("/")[2]);
  if (s) return json({ id: at.split("/")[2], payment_status: s.payment_status, payment_intent: `pi_${at.split("/")[2]}`, metadata: { paymentId: s.paymentId }, amount_total: 100 });
  return json({ error: { message: "unexpected" } }, 404);
}) as typeof fetch;
test.after(() => {
  globalThis.fetch = realFetch;
  return rm(dir, { recursive: true, force: true });
});

let n = 0;
async function unpaid(kind = "story") {
  const phone = `+1555016${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(Date.now() % 1000).padStart(3, "0")}`;
  const a = await db.account.create({ data: { phone, name: "payment erase test" } });
  const p = await createStory(a.id, { topic: "바다", status: "look_confirm", steps7: true, service: "story" });
  const session = `cs_test${Date.now()}${n++}`;
  const pay = await db.payment.create({
    data: { accountId: a.id, ...(kind === "story" ? { projectId: p.id } : { addonFor: p.id, kind }), amountCents: 2900, status: "pending", provider: "stripe", providerRef: session },
  });
  sessions.set(session, { payment_status: "paid", paymentId: pay.id });
  return { a, p, pay, session };
}
const payOf = (id: string) => db.payment.findUniqueOrThrow({ where: { id } });
const storyOf = (id: string) => db.project.findUniqueOrThrow({ where: { id } });
const money = (projectId: string) => db.event.findMany({ where: { projectId, type: "paid_after_erase" } });

test("an erase cancels the story's open payments and closes the Stripe page; another story's payment stays", async () => {
  for (const kind of ["story", "long"]) {
    const other = await unpaid();
    const { a, p, pay, session } = await unpaid(kind);
    await eraseStory(a.id, p.id, "my");
    assert.equal((await payOf(pay.id)).status, "canceled");
    assert.ok(calls.includes(`POST checkout/sessions/${session}/expire`));
    assert.equal((await payOf(other.pay.id)).status, "pending");
    assert.ok(!calls.includes(`POST checkout/sessions/${other.session}/expire`));
  }
});

test("a Stripe page that cannot be closed, or a Stripe that does not answer, does not stop the erase", { timeout: 60_000 }, async () => {
  for (const how of ["refused", "silent"] as const) {
    const { a, p, pay } = await unpaid();
    expireFails = how;
    const alive = setTimeout(() => {}, 30_000); // the server's other work; here nothing else keeps the process up
    try {
      assert.deepEqual(await eraseStory(a.id, p.id, "my"), { erased: [p.id] });
    } finally {
      expireFails = false;
      clearTimeout(alive);
    }
    assert.equal((await payOf(pay.id)).status, "canceled");
    assert.equal(await db.event.count({ where: { projectId: p.id, type: "story_erased" } }), 1);
  }
});

test("money for an erased story: recorded as received, the story stays unpaid, nothing starts, no refund by itself", async () => {
  for (const kind of ["story", "long"]) {
    const { a, p, pay, session } = await unpaid(kind);
    await eraseStory(a.id, p.id, "my");
    const before = calls.length;
    // the webhook and the return page, both
    assert.equal(await settleSession(session), "/my?refund=1");
    assert.equal(await settleSession(session), "/my?refund=1");
    const got = await payOf(pay.id);
    assert.deepEqual([got.status, got.method, got.providerRef, got.amountCents], ["paid", "card", `pi_${session}`, 2900]);
    assert.ok(got.paidAt);
    const s = await storyOf(p.id);
    assert.deepEqual([s.paidAt, s.status, s.longPaid], [null, "erased", false]);
    assert.equal((await money(p.id)).length, 1);
    assert.deepEqual((await money(p.id))[0].detail, { cents: 2900 });
    assert.ok(!calls.slice(before).some((x) => x.includes("refund")));
    // the mark for Tim is not content: the erase stays finished, and a re-run keeps it
    assert.ok(!(await eraseUnfinished()).includes(p.id));
    await eraseContent(p.id);
    assert.equal((await money(p.id)).length, 1);
  }
});

test("erased between the check and the payment: the story is not paid, the money is recorded", async () => {
  const { a, p, pay, session } = await unpaid();
  // the erase lands right when Stripe's answer is written on the payment
  const update = db.payment.update.bind(db.payment);
  (db.payment as unknown as { update: unknown }).update = async (x: never) => {
    (db.payment as unknown as { update: unknown }).update = update;
    const r = await update(x);
    await eraseStory(a.id, p.id, "my");
    return r;
  };
  assert.equal(await settleSession(session), "/my?refund=1");
  assert.equal((await storyOf(p.id)).paidAt, null);
  assert.equal((await payOf(pay.id)).status, "paid");
  assert.equal((await money(p.id)).length, 1);
});

test("the webhook answers 200 for an erased story", async () => {
  const { a, p, session } = await unpaid();
  await eraseStory(a.id, p.id, "my");
  const { POST } = await import("../app/api/stripe/webhook/route");
  const raw = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: session } } });
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET!).update(`${t}.${raw}`).digest("hex");
  const res = await POST(new Request("http://localhost/api/stripe/webhook", { method: "POST", body: raw, headers: { "stripe-signature": `t=${t},v1=${sig}` } }) as never);
  assert.equal(res.status, 200);
  assert.equal((await money(p.id)).length, 1);
});

test("an erased story cannot be paid: no payment, no checkout page, not marked paid", async () => {
  const { a, p, pay } = await unpaid();
  await eraseStory(a.id, p.id, "my");
  await assert.rejects(() => openStoryPayment(a.id, p.id));
  // even if a payment were open again
  await db.payment.update({ where: { id: pay.id }, data: { status: "pending" } });
  const before = calls.length;
  await assert.rejects(() => checkoutUrl(pay.id, a.phone, "/my"));
  assert.equal(calls.length, before);
  for (const how of ["card", "pilot", "coupon"]) assert.equal(await markPaid(pay.id, how), "/my");
  assert.equal((await payOf(pay.id)).status, "pending");
  assert.equal((await storyOf(p.id)).paidAt, null);
  const addon = await db.payment.create({ data: { accountId: a.id, addonFor: p.id, kind: "long", amountCents: 2000, status: "pending" } });
  await assert.rejects(() => applyAddon(addon.id, "card"));
  assert.equal((await payOf(addon.id)).status, "pending");
});

test("a story that is not erased is paid once, as before; its payment refunded before an erase raises nothing", async () => {
  const { a, p, pay, session } = await unpaid();
  await db.project.update({ where: { id: p.id }, data: { status: "telling" } }); // not the last check: nothing starts here
  assert.match((await settleSession(session))!, /^\/p\//);
  const paidAt = (await storyOf(p.id)).paidAt;
  assert.ok(paidAt);
  assert.match((await settleSession(session))!, /^\/p\//);
  assert.deepEqual((await storyOf(p.id)).paidAt, paidAt);
  assert.equal(await db.event.count({ where: { projectId: p.id, type: "paid" } }), 1);
  // canceled with a refund, then erased: the old return link shows the list, no alert
  await db.payment.update({ where: { id: pay.id }, data: { status: "refunded" } });
  await db.project.update({ where: { id: p.id }, data: { status: "canceled", canceledAt: new Date() } });
  await eraseStory(a.id, p.id, "my");
  assert.equal(await settleSession(session), "/my");
  assert.equal((await payOf(pay.id)).status, "refunded");
  assert.equal((await money(p.id)).length, 0);
});
