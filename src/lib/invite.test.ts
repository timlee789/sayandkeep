import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as erase.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("invite.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { GET } from "@/app/i/[token]/route";
import { db } from "./db";
import { createInvite, isPreview, openInvite } from "./invite";

/** An invited guest is counted once, when they themselves open the link: not when Tim makes it or a messenger looks at it. */
const accounts: string[] = [];
test.after(async () => {
  await db.invite.deleteMany({ where: { accountId: { in: accounts } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
});
const phone = () => `404${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
async function invite(number = phone()) {
  const inv = await createInvite("시험손님", number);
  accounts.push(inv.accountId);
  return inv;
}
const account = (id: string) => db.account.findUniqueOrThrow({ where: { id } });

const IMESSAGE = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

test("the first opening is kept, later ones only move the last", async () => {
  const inv = await invite();
  assert.equal((await account(inv.accountId)).firstLoginAt, null);
  await openInvite(inv.token);
  const first = (await account(inv.accountId)).firstLoginAt;
  assert.ok(first);
  await new Promise((r) => setTimeout(r, 5));
  await openInvite(inv.token);
  const a = await account(inv.accountId);
  assert.equal(a.firstLoginAt?.getTime(), first.getTime());
  assert.ok(a.lastLoginAt! > first);
});

test("inviting someone who was a test account makes them a customer", async () => {
  const number = phone();
  const inv = await invite(number);
  await db.account.update({ where: { id: inv.accountId }, data: { isTest: true } });
  const again = await createInvite("", number);
  assert.equal(again.accountId, inv.accountId);
  assert.equal((await account(inv.accountId)).isTest, false);
});

test("a messenger that looks at the link for its preview is not the guest", async () => {
  const inv = await invite();
  const res = await GET(new Request(`http://localhost/i/${inv.token}`, { headers: { "user-agent": IMESSAGE } }), { params: Promise.resolve({ token: inv.token }) });
  assert.equal(res.status, 307);
  assert.equal(new URL(res.headers.get("location")!).pathname, "/");
  assert.equal(res.headers.get("set-cookie"), null);
  assert.equal((await account(inv.accountId)).firstLoginAt, null);
  assert.equal((await db.invite.findUniqueOrThrow({ where: { id: inv.id } })).opens, 0);
});

test("previews are told from people, also inside a messenger's own browser", () => {
  for (const ua of [IMESSAGE, "facebookexternalhit/1.1; kakaotalk-scrap/1.0; +https://devtalk.kakao.com/t/scrap/33984", "WhatsApp/2.23.20.0", "TelegramBot (like TwitterBot)", "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)"])
    assert.equal(isPreview(ua), true, ua);
  for (const ua of [
    IPHONE,
    `${IPHONE} KAKAOTALK 11.0.0`,
    `${IPHONE} [FBAN/FBIOS;FBAV/450.0.0]`,
    "Mozilla/5.0 (Linux; Android 14; CUBOT KINGKONG 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36",
    "",
    null,
  ])
    assert.equal(isPreview(ua), false, String(ua));
});
