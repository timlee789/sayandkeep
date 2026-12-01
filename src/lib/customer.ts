import { cookies } from "next/headers";
import { randomInt } from "node:crypto";
import { db } from "./db";
import { hashToken, newToken, safeEqual, sign } from "./tokens";
import { logEvent } from "./flow";

/**
 * Customer login and payment (DEC-017/018).
 * - Anyone can see the open pages; login comes right before the AI's first job.
 * - Login: phone number + 6-digit code by text message. No SMS service yet → test mode (the code is shown on screen).
 * - Payment: Stripe later. For now a fake checkout page in this site (provider "fake").
 */

const COOKIE = "sk_customer";
const KEEP_DAYS = 90;
const CODE_MINUTES = 10;
const CODE_TRIES = 5;

/** Price of one story (cents). Tim decides; $49 is only the test value (RESEARCH-가격 v1). */
export const priceCents = () => {
  const n = Number(process.env.PRICE_CENTS);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 4900;
};
/** What one story includes (DEC-017 4절 7). */
export const INCLUDED = ["글 다듬기 대화", "장면 그림", "성우 목소리", "영상 만들기", "YouTube 올리기 준비"];

export const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/** Help contact for [도움] (DEC-018: Tim's phone during the pilot). Empty until Tim sets HELP_PHONE. */
export const helpPhone = () => (process.env.HELP_PHONE ?? "").trim();

/** Until an SMS service is set up, the code is shown on screen. */
export const smsTestMode = () => !process.env.SMS_PROVIDER;

/** US numbers only for now: 10 digits (or 11 starting with 1). Returns +1XXXXXXXXXX or null. */
export function normalizePhone(input: string): string | null {
  const d = input.replace(/\D/g, "");
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  return null;
}
export const showPhone = (p: string) => {
  const d = p.replace(/^\+1/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p;
};

// --- session ---------------------------------------------------------------

const cookieValue = (accountId: string) => `${accountId}.${sign(`customer:${accountId}`)}`;

export async function setCustomerCookie(accountId: string) {
  (await cookies()).set(COOKIE, cookieValue(accountId), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: KEEP_DAYS * 24 * 3600,
  });
}

export async function clearCustomerCookie() {
  (await cookies()).delete(COOKIE);
}

/** The logged-in customer, or null. */
export async function currentAccount() {
  if (!process.env.SESSION_SECRET) return null;
  const v = (await cookies()).get(COOKIE)?.value;
  if (!v) return null;
  const id = v.split(".")[0];
  if (!id || !safeEqual(v, cookieValue(id))) return null;
  return db.account.findUnique({ where: { id } });
}

// --- login code ------------------------------------------------------------

/** Make a code for this phone. In test mode the code is returned so the page can show it. */
export async function sendLoginCode(phone: string): Promise<{ testCode?: string }> {
  const account = await db.account.upsert({ where: { phone }, update: {}, create: { phone } });
  const recent = await db.loginCode.count({
    where: { accountId: account.id, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } },
  });
  if (recent >= 5) throw new Error("확인 번호를 너무 많이 받으셨어요. 한 시간 뒤에 다시 해 주세요.");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.loginCode.updateMany({ where: { accountId: account.id, usedAt: null }, data: { usedAt: new Date() } });
  await db.loginCode.create({
    data: {
      accountId: account.id,
      codeHash: hashToken(`${account.id}:${code}`),
      expiresAt: new Date(Date.now() + CODE_MINUTES * 60 * 1000),
    },
  });
  if (smsTestMode()) return { testCode: code };
  // A real SMS service is connected only after Tim agrees (paid). Nothing is sent before that.
  throw new Error("문자 보내기가 아직 연결되지 않았어요.");
}

/** Check the code. On success the customer is logged in on this phone for 90 days. */
export async function verifyLoginCode(phone: string, code: string): Promise<"ok" | "wrong" | "expired"> {
  const account = await db.account.findUnique({ where: { phone } });
  if (!account) return "expired";
  const lc = await db.loginCode.findFirst({
    where: { accountId: account.id, usedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!lc || lc.expiresAt < new Date() || lc.tries >= CODE_TRIES) return "expired";
  if (!safeEqual(lc.codeHash, hashToken(`${account.id}:${code.replace(/\D/g, "")}`))) {
    await db.loginCode.update({ where: { id: lc.id }, data: { tries: { increment: 1 } } });
    return "wrong";
  }
  await db.loginCode.update({ where: { id: lc.id }, data: { usedAt: new Date() } });
  await db.account.update({ where: { id: account.id }, data: { lastLoginAt: new Date() } });
  await setCustomerCookie(account.id);
  return "ok";
}

// --- payment -----------------------------------------------------------------

export async function findCoupon(code: string) {
  const c = await db.coupon.findUnique({ where: { code: code.trim().toUpperCase() } });
  if (!c || !c.active || (c.usesLeft !== null && c.usesLeft <= 0)) return null;
  return c;
}

export const afterCoupon = (cents: number, percentOff: number) =>
  Math.max(0, Math.round((cents * (100 - Math.min(100, Math.max(0, percentOff)))) / 100));

/** A pending payment for one new story. Reuses the open one if there is one. */
export async function openPayment(accountId: string) {
  const open = await db.payment.findFirst({ where: { accountId, status: "pending", projectId: null } });
  if (open) return open;
  return db.payment.create({ data: { accountId, amountCents: priceCents(), status: "pending" } });
}

/** Mark paid and open the story. Returns the customer link path. */
export async function markPaid(paymentId: string, method: string, extra: { couponCode?: string } = {}) {
  const pay = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
  if (pay.status === "paid" && pay.projectId) return linkFor(pay.accountId, pay.projectId);
  await db.payment.update({
    where: { id: pay.id },
    data: { status: "paid", method, paidAt: new Date(), couponCode: extra.couponCode ?? pay.couponCode },
  });
  if (extra.couponCode) {
    await db.coupon.updateMany({
      where: { code: extra.couponCode, usesLeft: { not: null } },
      data: { usesLeft: { decrement: 1 } },
    });
  }
  const project = await createStory(pay.accountId);
  await db.payment.update({ where: { id: pay.id }, data: { projectId: project.id } });
  await db.project.update({ where: { id: project.id }, data: { paidAt: new Date() } });
  await logEvent(project.id, "paid", { method, cents: pay.amountCents, provider: pay.provider });
  return linkFor(pay.accountId, project.id);
}

/** A new story (project) for this account, like the admin "새 이야기". */
async function createStory(accountId: string) {
  const account = await db.account.findUniqueOrThrow({ where: { id: accountId } });
  const template = await db.guideTemplate.findFirst({
    where: { status: "active" },
    orderBy: [{ caseType: "asc" }, { version: "desc" }],
  });
  const count = await db.project.count();
  return db.project.create({
    data: {
      code: `C${String(count + 1).padStart(2, "0")}`,
      flow: "v9",
      accountId,
      participants: { create: { role: "subject", name: account.name || "고객", contact: account.phone } },
      ...(template
        ? {
            guide: {
              create: {
                templateId: template.id,
                templateVersion: template.version,
                opening: template.opening,
                scopePrompts: template.scopePrompts as object,
                cards: template.cards as object,
                groupingHint: template.groupingHint,
                tone: template.tone,
                showHint: template.showHint,
              },
            },
          }
        : {}),
      events: { create: { type: "created", detail: { by: "customer" } } },
    },
  });
}

/**
 * A fresh customer link for the account's story. Old links made this way are switched off,
 * so only the newest one (the one in this browser) works. Links Tim made are left alone.
 */
export async function linkFor(accountId: string, projectId: string) {
  const subject = await db.participant.findFirstOrThrow({
    where: { projectId, role: "subject", project: { accountId } },
  });
  const token = newToken();
  await db.accessLink.updateMany({
    where: { participantId: subject.id, revokedAt: null, expiresAt: { not: null } },
    data: { revokedAt: new Date() },
  });
  await db.accessLink.create({
    data: {
      participantId: subject.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + KEEP_DAYS * 24 * 3600 * 1000),
    },
  });
  return `/p/${token}`;
}

/** For a son or daughter paying: a link sent by text message (test mode: shown on screen). */
export async function childPayLink(paymentId: string, payerPhone: string) {
  const token = newToken();
  await db.payment.update({
    where: { id: paymentId },
    data: { payerPhone, payTokenHash: hashToken(token), method: "child" },
  });
  return `/pay/child/${token}`;
}

export async function paymentByChildToken(token: string) {
  return db.payment.findUnique({ where: { payTokenHash: hashToken(token) } });
}
