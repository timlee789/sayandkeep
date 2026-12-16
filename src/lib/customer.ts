import { notKeep } from "./keep/rules";
import { cache } from "react";
import { cookies } from "next/headers";
import { randomInt } from "node:crypto";
import { db } from "./db";
import { hashToken, newToken, safeEqual, sign } from "./tokens";
import { logEvent } from "./flow";
import { aiLimits, asKind, clipsPrice, launchLeft as launchLeftNow, lengthFor, MIN_SCRIPT_SEC, priceNow, priceOf, scriptPrice, type VideoKind } from "./price";

/**
 * Customer login and payment (DEC-017/018).
 * - Anyone can see the open pages; login comes right before the AI's first job.
 * - Login: phone number + 6-digit code by text message. No SMS service yet → test mode (the code is shown on screen).
 * - Payment: Stripe later. For now a fake checkout page in this site (provider "fake").
 */

const COOKIE = "sk_customer";
const KEEP_DAYS = 365; // seniors often come back weeks later: stay logged in on this phone for a year
const CODE_MINUTES = 10;
const CODE_TRIES = 5;

const envCents = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
};
export const bundleCents = () => envCents("BUNDLE_CENTS", 11900);
export const BUNDLE_STORIES = 3;
/** DEC-021: the video is up to 3 minutes; "긴 이야기" makes it up to 6 (Tim 2026-12-04: $5 more); 3 more moving scenes for $9. */
export const BASE_SEC = 180;
export const LONG_SEC = 360;
export const longCents = () => envCents("LONG_CENTS", 500);
export const clipsCents = () => envCents("CLIP_PACK_CENTS", 900);
export const AI_IMAGE_BASE = 12;
export const AI_VIDEO_BASE = 3;
export const CLIP_PACK = 3;
export const BUNDLE_MONTHS = 12;
export async function storyPrice(long = false, kind: VideoKind = "pictures") {
  return priceOf(kind, long ? LONG_SEC : BASE_SEC);
}

export const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/** Help contact for [도움] (DEC-018: Tim's phone during the pilot). Empty until Tim sets HELP_PHONE. */
export const helpPhone = () => (process.env.HELP_PHONE ?? "").trim();
/** Tim 2026-12-12: during the pilot [도움] shows an email only (SUPPORT_EMAIL). */
export const helpEmail = () => (process.env.SUPPORT_EMAIL ?? "").trim();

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

/** The same, read once per screen (the page and the [내 영상] link in the frame). Not for server actions. */
export const currentAccountOnce = cache(currentAccount);

/** Tim 2026-12-12: an invited pilot customer — no pay screen, no extras. */
export async function isPilotFree(accountId: string | null | undefined) {
  if (!accountId) return false;
  const a = await db.account.findUnique({ where: { id: accountId }, select: { pilotFree: true } });
  return !!a?.pilotFree;
}

// --- login code ------------------------------------------------------------

/** Make a code for this phone. In test mode the code is returned so the page can show it. */
export async function sendLoginCode(phone: string): Promise<{ testCode?: string }> {
  // Tim 2026-12-12: in test mode the code is not texted, so a number alone would open that person's stories.
  // Only Tim (admin) may log in by number until an SMS service is connected; customers use invite links.
  if (smsTestMode()) {
    const { isAdmin } = await import("./access");
    if (!(await isAdmin())) throw new Error("지금은 받으신 문자의 링크로만 들어오실 수 있어요.");
  }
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
  // Tim 2026-12-14: Twilio Verify makes and texts its own code; the row above only counts the sends and the tries
  const { sendVerifyCode } = await import("./sms");
  await sendVerifyCode(phone);
  return {};
}

/** They came in (by link or by code): the last time, and, kept for good, the first. */
export async function markLogin(accountId: string) {
  const now = new Date();
  await db.account.update({ where: { id: accountId }, data: { lastLoginAt: now } });
  await db.account.updateMany({ where: { id: accountId, firstLoginAt: null }, data: { firstLoginAt: now } });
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
  const digits = code.replace(/\D/g, "");
  if (!smsTestMode()) {
    // Tim 2026-12-14: Twilio checks the code it texted
    const { checkVerifyCode } = await import("./sms");
    const r = digits.length >= 4 && digits.length <= 8 ? await checkVerifyCode(phone, digits) : "wrong";
    if (r !== "ok") {
      await db.loginCode.update({ where: { id: lc.id }, data: { tries: { increment: 1 }, ...(r === "expired" ? { usedAt: new Date() } : {}) } });
      return r;
    }
  } else if (!safeEqual(lc.codeHash, hashToken(`${account.id}:${digits}`))) {
    await db.loginCode.update({ where: { id: lc.id }, data: { tries: { increment: 1 } } });
    return "wrong";
  }
  await db.loginCode.update({ where: { id: lc.id }, data: { usedAt: new Date() } });
  await markLogin(account.id);
  await setCustomerCookie(account.id);
  return "ok";
}

/** A pending payment for one new story (or the 3-story bundle). Reuses the open one if there is one. */
export async function openPayment(accountId: string, kind: "one" | "bundle" = "one") {
  const stories = kind === "bundle" ? BUNDLE_STORIES : 1;
  const amount = kind === "bundle" ? bundleCents() : (await storyPrice()).cents;
  const open = await db.payment.findFirst({ where: { accountId, status: "pending", projectId: null, stories } });
  if (open) {
    // keep the price up to date (e.g. the launch price ran out), unless a coupon was used
    if (!open.couponCode && open.amountCents !== amount) return db.payment.update({ where: { id: open.id }, data: { amountCents: amount } });
    return open;
  }
  return db.payment.create({ data: { accountId, amountCents: amount, stories, status: "pending" } });
}

/** A coupon gives 20% (or what the coupon says) off the list price — or the launch price, whichever is lower. Not for bundles. */
/** Tim 2026-12-04: the payment for a story that already exists, right before it is made. The price follows its length. */
export async function openStoryPayment(accountId: string, projectId: string) {
  const p = await db.project.findFirstOrThrow({ where: { id: projectId, accountId, erasedAt: null } });
  let amount: number;
  if (p.videoKind === "clips") {
    // DEC-054 ③: $25 (up to 3 minutes) now; the minutes past it when the edit is approved (approveEdit)
    const price = clipsPrice(0);
    amount = price.cents;
    await db.project.update({ where: { id: p.id }, data: { paidSec: price.sec } });
  } else if (p.steps7) {
    // DEC-043: the 7-step stories pay by the script length (3 to 10 minutes)
    const price = scriptPrice(asKind(p.videoKind), await scriptSecOf(p.id));
    amount = price.cents;
    await db.project.update({ where: { id: p.id }, data: { paidSec: price.sec } });
  } else amount = (await priceOf(asKind(p.videoKind), p.targetSec)).cents;
  const open = await db.payment.findFirst({ where: { projectId, status: "pending", kind: "story" } });
  if (open) return open.amountCents === amount || open.couponCode ? open : db.payment.update({ where: { id: open.id }, data: { amountCents: amount } });
  return db.payment.create({ data: { accountId, projectId, amountCents: amount, stories: 1, status: "pending" } });
}

/** DEC-039: up to the moment Tim approves the scenes (the pictures start), the customer can cancel and get everything back. */
const MAKING = new Set([
  "scene_preparing", "collecting_assets", "pictures_tim_review", "reading", "voice_cutting", "pictures_review", "assets_ready", "video_rendering", "video_failed",
  "video_tim_review", "video_customer_review", "video_approved", "youtube_preparing", "youtube_review", "youtube_failed",
  "delivered", "video_comment", "done", "canceled",
  // DEC-050 ③: once paid the clips are looked at right away (Claude and whisper cost money)
  "clips_looking", "edit_making", "edit_review", "voice_pick", "voice_script", "voice_reading", "voice_typecast", "final_making",
  "clips_final_review", "clips_comment", "clips_failed",
]);
export const canCancel = (p: { paidAt: Date | null; canceledAt: Date | null; status: string }) =>
  !!p.paidAt && !p.canceledAt && !MAKING.has(p.status);

/**
 * Cancel and refund in full (the story and any length upgrade). The checkout is still the fake one,
 * so the refund is only marked here; with a real card service this is where its refund is called.
 */
export async function cancelStory(accountId: string, projectId: string) {
  const p = await db.project.findFirstOrThrow({ where: { id: projectId, accountId } });
  if (!canCancel(p)) return false;
  const pays = await db.payment.findMany({ where: { status: "paid", OR: [{ projectId }, { addonFor: projectId }] } });
  // Tim 2026-12-14: real card payments are refunded through Stripe first (a failed refund stops the cancel)
  const { refund } = await import("./stripe");
  for (const x of pays) await refund(x);
  const now = new Date();
  await db.$transaction([
    db.payment.updateMany({ where: { id: { in: pays.map((x) => x.id) } }, data: { status: "refunded", refundedAt: now } }),
    db.payment.updateMany({ where: { status: "pending", OR: [{ projectId }, { addonFor: projectId }] }, data: { status: "canceled" } }),
    db.project.update({ where: { id: projectId }, data: { status: "canceled", canceledAt: now } }),
  ]);
  await logEvent(projectId, "canceled_refunded", { cents: pays.reduce((n, x) => n + x.amountCents, 0), payments: pays.length, provider: pays[0]?.provider ?? null });
  return true;
}

/** The story this payment is for (its own, or the one an add-on is for) was erased by the customer: nothing to pay. */
export async function paymentErased(pay: { projectId: string | null; addonFor: string | null }): Promise<boolean> {
  const id = pay.projectId ?? pay.addonFor;
  return !!id && (await db.project.count({ where: { id, erasedAt: { not: null } } })) > 0;
}

/** Mark paid and open the story. Returns the customer link path (/my for a story erased meanwhile: nothing is marked paid). */
export async function markPaid(paymentId: string, method: string, extra: { couponCode?: string } = {}) {
  const pay = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
  if (pay.status === "paid" && pay.projectId) return linkFor(pay.accountId, pay.projectId);
  // Tim 2026-12-04: paying for a story that already exists (at the end) → it is locked and making starts
  if (pay.projectId && pay.kind === "story") {
    const projectId = pay.projectId;
    // both or neither, the story first (as the erase does): a story is either paid or erased, never both
    const paid = await db.$transaction(async (tx) => {
      if (!(await tx.project.updateMany({ where: { id: projectId, erasedAt: null }, data: { paidAt: new Date() } })).count) return false;
      await tx.payment.update({ where: { id: pay.id }, data: { status: "paid", method, paidAt: new Date(), couponCode: extra.couponCode ?? pay.couponCode } });
      return true;
    });
    if (!paid) return "/my";
    const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
    // DEC-039: paid first (before the story) → just open the story; paid at the last check (older stories) → start making
    const atEnd = p.status === "look_confirm";
    await logEvent(pay.projectId, "paid", { method, cents: pay.amountCents, provider: pay.provider, at: atEnd ? "before_making" : "first" });
    if (atEnd) {
      const { lockAndStart } = await import("./look");
      await lockAndStart(pay.projectId);
    }
    // DEC-050 ③: paid after 몇 가지 물음 → the worker starts looking at the clips
    if (p.videoKind === "clips" && p.status === "clips_questions") await db.project.update({ where: { id: p.id }, data: { status: "clips_looking" } });
    return linkFor(pay.accountId, pay.projectId);
  }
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
  if (pay.stories > 1) {
    await db.account.update({
      where: { id: pay.accountId },
      data: { credits: { increment: pay.stories - 1 }, creditsUntil: new Date(Date.now() + BUNDLE_MONTHS * 30.5 * 24 * 3600 * 1000) },
    });
  }
  const project = await createStory(pay.accountId);
  await db.payment.update({ where: { id: pay.id }, data: { projectId: project.id } });
  await db.project.update({ where: { id: project.id }, data: { paidAt: new Date() } });
  await logEvent(project.id, "paid", { method, cents: pay.amountCents, provider: pay.provider });
  return linkFor(pay.accountId, project.id);
}

// --- add-ons (DEC-021) ---------------------------------------------------------

export const ADDON_LABEL: Record<string, string> = { long: "긴 이야기 (6분까지)", clips: `움직이는 장면 ${CLIP_PACK}개 더`, upgrade: "영상 길이 늘리기" };

/** DEC-039: the text came out longer than the length paid for → pay the difference to the length that holds it. */
export async function openUpgrade(accountId: string, projectId: string, sec: number) {
  const p = await db.project.findFirstOrThrow({ where: { id: projectId, accountId } });
  const to = lengthFor(sec);
  if (!to || to <= p.targetSec) throw new Error("no longer length to buy");
  const left = await launchLeftNow();
  const kind = asKind(p.videoKind);
  const amountCents = Math.max(0, priceNow(kind, to, left).cents - priceNow(kind, p.targetSec, left).cents);
  const open = await db.payment.findFirst({ where: { accountId, status: "pending", kind: "upgrade", addonFor: projectId } });
  if (open) return db.payment.update({ where: { id: open.id }, data: { amountCents, targetSec: to } });
  return db.payment.create({ data: { accountId, amountCents, stories: 0, kind: "upgrade", targetSec: to, addonFor: projectId, status: "pending" } });
}

/** A pending add-on payment for a story. Reuses the open one. */
export async function openAddon(accountId: string, projectId: string, kind: "long" | "clips") {
  const amountCents = kind === "long" ? longCents() : clipsCents();
  const open = await db.payment.findFirst({ where: { accountId, status: "pending", kind, addonFor: projectId } });
  if (open) return open.amountCents === amountCents ? open : db.payment.update({ where: { id: open.id }, data: { amountCents } });
  return db.payment.create({ data: { accountId, amountCents, stories: 0, kind, addonFor: projectId, status: "pending" } });
}

/** Paid: the story gets what was bought. Returns the story's project id. */
export async function applyAddon(paymentId: string, method: string) {
  const pay = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
  if (!pay.addonFor || pay.kind === "story") throw new Error("not an add-on");
  if (pay.status === "paid") return pay.addonFor;
  const addonFor = pay.addonFor;
  await db.$transaction(async (tx) => {
    // the story's row first, as the erase does: an add-on never becomes paid on an erased story
    if (!(await tx.project.updateMany({ where: { id: addonFor, erasedAt: null }, data: { updatedAt: new Date() } })).count) throw new Error("the story was erased");
    await tx.payment.update({ where: { id: pay.id }, data: { status: "paid", method, paidAt: new Date() } });
  });
  const p = await db.project.findUniqueOrThrow({ where: { id: pay.addonFor } });
  if (pay.kind === "long" && !p.longPaid) {
    await db.project.update({
      where: { id: p.id },
      data: { longPaid: true, targetSec: LONG_SEC, aiImageMax: { increment: AI_IMAGE_BASE }, aiVideoMax: { increment: AI_VIDEO_BASE } },
    });
  }
  if (pay.kind === "clips") await db.project.update({ where: { id: p.id }, data: { aiVideoMax: { increment: CLIP_PACK } } });
  if (pay.kind === "upgrade" && pay.targetSec && pay.targetSec > p.targetSec) {
    await db.project.update({ where: { id: p.id }, data: { targetSec: pay.targetSec, longPaid: true, ...aiLimits(pay.targetSec) } });
  }
  await logEvent(p.id, "addon_paid", { kind: pay.kind, cents: pay.amountCents, method });
  return p.id;
}

/** The database, or a transaction of it (keep/toVideo.ts makes a video copy inside one). */
export type DbClient = Omit<typeof db, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;

/**
 * One at a time per account: making a video copy of a kept part (keep/toVideo.ts) and erasing (erase.ts), so a part being
 * erased gets no new copy and a copy being made is seen by the erase. Held until the transaction ends.
 */
export const lockKeepVideos = (accountId: string, tx: DbClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`keep_to_video:${accountId}`}))`;

/** The story code was taken by a story made at the same moment (not another unique rule, such as a title's part number). */
export const codeTaken = (e: unknown) =>
  (e as { code?: string }).code === "P2002" && /Project_code_key|"fields":\["\W*code\W*"\]|"target":\["code"\]/.test(JSON.stringify((e as { meta?: unknown }).meta ?? null));

type StoryExtra = {
  /** chosen before the create, so files can be stored in its folder first (keep/toVideo.ts) */
  id?: string;
  videoKind?: VideoKind; targetSec?: number; aiImageMax?: number; aiVideoMax?: number;
  /** keep stories: set in the same write as the create, so a unique violation leaves nothing behind */
  service?: string; steps7?: boolean; status?: string; paidAt?: Date; look?: string | null; layoutC?: boolean; topic?: string; keepSeriesId?: string; keepPart?: number; wantVideo?: string | null;
  /** video copies of a kept part (keep/toVideo.ts) */
  keepFromId?: string; textMode?: string; stage?: number; tellerGender?: string | null; narrationVoice?: string | null;
};

/**
 * A new story (project) for this account, like the admin "새 이야기". Two stories made at once may take the same code:
 * tried again. Inside a transaction (client) the failed write has ended it, so its owner runs it again (keepToVideo).
 */
export async function createStory(accountId: string, extra: StoryExtra = {}, client: DbClient = db) {
  for (let tries = 1; ; tries++) {
    try {
      return await newStory(accountId, extra, client);
    } catch (e) {
      if (client !== db || tries >= 5 || !codeTaken(e)) throw e;
    }
  }
}

async function newStory(accountId: string, extra: StoryExtra, client: DbClient) {
  const account = await client.account.findUniqueOrThrow({ where: { id: accountId } });
  const template = await client.guideTemplate.findFirst({
    where: { status: "active" },
    orderBy: [{ caseType: "asc" }, { version: "desc" }],
  });
  const codeOf = (n: number) => `C${String(n).padStart(2, "0")}`;
  let no = (await client.project.count()) + 1;
  while (await client.project.count({ where: { code: codeOf(no) } })) no++;
  return client.project.create({
    data: {
      code: codeOf(no),
      flow: "v9",
      accountId,
      ...extra,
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
  // A6 (Tim 2026-12-13): only this browser's older links are switched off, and only after a day — a second tab
  // or an upload still running keeps working. Links in texts (lib/texts textLinkPath: a longer life,
  // TEXT_LINK_DAYS) are never switched off here.
  const day = 24 * 3600 * 1000;
  const old = await db.accessLink.findMany({
    where: { participantId: subject.id, revokedAt: null, expiresAt: { not: null }, createdAt: { lt: new Date(Date.now() - day) } },
    select: { id: true, createdAt: true, expiresAt: true },
  });
  const mine = old.filter((l) => l.expiresAt && +l.expiresAt - +l.createdAt <= (KEEP_DAYS + 1) * day).map((l) => l.id);
  if (mine.length) await db.accessLink.updateMany({ where: { id: { in: mine } }, data: { revokedAt: new Date() } });
  await db.accessLink.create({
    data: {
      participantId: subject.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + KEEP_DAYS * 24 * 3600 * 1000),
    },
  });
  return `/p/${token}`;
}

export async function paymentByChildToken(token: string) {
  return db.payment.findUnique({ where: { payTokenHash: hashToken(token) } });
}

// --- DEC-045 (Tim 2026-12-06): one unpaid story at a time; each story has its own 7-step screen ------------

/** Paid stories waiting for the customer (pictures to check, a video to see, the script to read). */
// clips (Tim 2026-12-13): the edit, the finished video and the voice steps wait for the customer too
export const NEEDS_YOU = ["reading", "pictures_review", "video_customer_review", "edit_review", "clips_final_review", "voice_pick", "voice_script", "voice_reading"];

/**
 * Tim 2026-12-15: 영상·사진 편집 has nothing to do with the customer's stories, so an unpaid story never holds up an edit,
 * nor an edit a story. "One at a time" (DEC-045) counts each of the two on its own.
 */
export type DraftLane = "clips" | "story";
export const laneOf = (videoKind?: string | null): DraftLane => (videoKind === "clips" ? "clips" : "story");
export const inLane = (lane: DraftLane) => ({ videoKind: lane === "clips" ? "clips" : { not: "clips" } });

/** The one story still being written (not paid, not canceled, not put aside); lane: only an edit, or only a story. */
export async function openDraft(accountId: string, client: DbClient = db, except?: string, lane?: DraftLane) {
  return client.project.findFirst({
    where: { accountId, ...(lane ? inLane(lane) : {}), ...(except ? { id: { not: except } } : {}), paidAt: null, canceledAt: null, stoppedAt: null, hiddenAt: null, status: { notIn: ["canceled", "delivered", "done"] } },
    orderBy: { updatedAt: "desc" },
  });
}

/** [+ 새 이야기]: a new 7-step story, or null when one is still being written (the customer chooses first). */
export async function startDraft(accountId: string, kind?: VideoKind, service?: string | null) {
  const open = await openDraft(accountId, db, undefined, laneOf(kind));
  // Tim 2026-12-11: a story with nothing in it yet (a service picked, then back to the menu) does not count —
  // it becomes the new choice instead of asking "쓰던 이야기가 있어요"
  const reuse = open && (await emptyDraft(open.id)) ? open : null;
  if (open && !reuse) return null;
  const project = reuse ?? (await createStory(accountId, { videoKind: kind ?? "pictures", targetSec: MIN_SCRIPT_SEC }));
  // DEC-044: every picture video is animation — no look to choose
  // screen C (DEC-049): talking stories begun while the switch is on use it from the start; older stories keep theirs
  const { LAYOUT_C } = await import("./talking");
  const clips = kind === "clips"; // DEC-050 ③: starts at 영상 올리기, no look, no talking layout
  const fresh = reuse ? { videoKind: kind ?? "pictures", topic: null, narrationVoice: null, voicePick: null } : {};
  await db.project.update({
    where: { id: project.id },
    data: { ...fresh, service: service ?? null, ...(clips ? { steps7: true, status: "clips_upload", look: null, layoutC: false } : { steps7: true, status: "telling", look: "anime", layoutC: LAYOUT_C }) },
  });
  await logEvent(project.id, reuse ? "story_restarted" : "story_started", { steps7: true, layoutC: LAYOUT_C, service: service ?? null });
  return linkFor(accountId, project.id);
}

/** Nothing said, written, uploaded or decided yet in a story being written. */
export async function emptyDraft(projectId: string, client: DbClient = db) {
  const p = await client.project.findUnique({ where: { id: projectId }, select: { status: true, paidAt: true, steps7: true } });
  if (!p?.steps7 || p.paidAt || (p.status !== "telling" && p.status !== "clips_upload")) return false;
  const [tellings, showings, clips, drafts] = await Promise.all([
    client.telling.count({ where: { projectId } }),
    client.showing.count({ where: { projectId } }),
    client.clip.count({ where: { projectId } }),
    client.draft.count({ where: { projectId } }),
  ]);
  return tellings + showings + clips + drafts === 0;
}

/**
 * Tim 2026-12-16 "지우는 버튼이 필요할것 같아요": every story on 내 영상 can be erased (before: only unpaid or canceled ones).
 * What happens to the money: "none" — nothing was paid (or it was given back already); "refund" — nothing is being made yet,
 * so it is canceled and given back in full first (canCancel, the same promise as /promise); "kept" — being made or finished.
 */
export type EraseMoney = "none" | "refund" | "kept";
export const eraseMoney = (p: { paidAt: Date | null; canceledAt: Date | null; status: string }): EraseMoney =>
  !p.paidAt || p.canceledAt ? "none" : canCancel(p) ? "refund" : "kept";
/** What eraseStory may erase: a story that can still be refunded is canceled first (hideStory). */
export const canHide = (p: { paidAt: Date | null; canceledAt: Date | null; status: string }) => eraseMoney(p) !== "refund";
/** Being made or finished: no refund any more. */
export const NO_REFUND = [...MAKING];

/**
 * [지우기] on 내 영상 (Tim 2026-12-15): really deletes the story (recordings, words, pictures, files), see erase.ts.
 * `asked`: what the customer was told about the money. When a refund was promised or nothing was said of money, and that
 * is no longer so (the making began, or it was paid meanwhile), nothing is erased. Pressed twice: the second call does nothing.
 * erase.ts imports canHide from here, so it is loaded lazily (no import cycle).
 */
export async function hideStory(accountId: string, projectId: string, asked: EraseMoney = "none") {
  const p = await db.project.findFirst({ where: { id: projectId, accountId, erasedAt: null, ...notKeep }, select: { paidAt: true, canceledAt: true, status: true } });
  const money = p ? eraseMoney(p) : "none";
  if (money === "kept" && asked !== "kept") throw new Error("그사이에 만들기가 시작됐어요. 다시 눌러 주세요.");
  if (money === "refund" && !(await cancelStory(accountId, projectId))) throw new Error("그사이에 만들기가 시작됐어요. 다시 눌러 주세요.");
  const { channelErased } = await import("./channel");
  await channelErased(projectId).catch(() => null);
  const { eraseStory } = await import("./erase");
  await eraseStory(accountId, projectId, "my");
}

/**
 * Tim (admin): show a story the customer took off 내 영상 again. An erased story cannot come back: returns false and
 * changes nothing. An unpaid one comes back as 쉬는 이야기.
 */
export async function unhideStory(projectId: string): Promise<boolean> {
  const p = await db.project.findUnique({ where: { id: projectId }, select: { erasedAt: true } });
  if (!p || p.erasedAt) return false;
  const n = await db.project.updateMany({ where: { id: projectId, erasedAt: null, hiddenAt: { not: null } }, data: { hiddenAt: null } });
  if (n.count) await logEvent(projectId, "story_unhidden");
  return true;
}

/** [그만두고 새로 시작]: the story being written is put aside (kept, not deleted), and a new one starts. */
export async function stopDraft(accountId: string, projectId: string) {
  const n = await db.project.updateMany({ where: { id: projectId, accountId, paidAt: null, stoppedAt: null }, data: { stoppedAt: new Date() } });
  if (n.count) await logEvent(projectId, "story_stopped");
}

/**
 * Where a logged-in customer lands (DEC-045): one paid story waiting for them → that story;
 * two or more → 영상 리스트; otherwise the story being written; otherwise 영상 리스트.
 */
export async function homeFor(accountId: string) {
  const waiting = await db.project.findMany({ where: { accountId, status: { in: NEEDS_YOU }, canceledAt: null }, select: { id: true }, take: 2 });
  if (waiting.length === 1) return linkFor(accountId, waiting[0].id);
  if (waiting.length > 1) return "/my";
  const draft = await openDraft(accountId);
  // A9 (Tim 2026-12-13): a story with nothing in it (a service picked, then back) is not taken up again — the three services
  if (draft && (await emptyDraft(draft.id))) return "/?home=1";
  return draft ? linkFor(accountId, draft.id) : "/my";
}

/** The confirmed script read aloud, in seconds (about 5 syllables a second, as lib/story readSeconds). */
export async function scriptSecOf(projectId: string) {
  const d = await db.draft.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: true } });
  const chars = (d?.paragraphs ?? []).map((x) => x.text).join("").replace(/\s/g, "").length;
  return Math.round(chars / 5);
}
