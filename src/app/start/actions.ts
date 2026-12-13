"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { after } from "next/server";
import { afterLongPaid, startScenario } from "@/lib/story";
import { db } from "@/lib/db";
import { isAdmin } from "@/lib/access";
import { asKind, CHOICE_COOKIE } from "@/lib/price";
import { serviceOf } from "@/lib/services";
import {
  applyAddon,
  couponCents,
  childPayLink,
  clearCustomerCookie,
  currentAccount,
  findCoupon,
  linkFor,
  markPaid,
  normalizePhone,
  openPayment,
  paymentByChildToken,
  homeFor,
  startDraft,
  stopDraft,
  hideStory,
  sendLoginCode,
  smsTestMode,
  verifyLoginCode,
} from "@/lib/customer";

const PHONE = "sk_phone"; // the number being logged in (not secret)
const TESTCODE = "sk_testcode"; // test mode only: shown on the code page until an SMS service is connected
const BACK = "sk_back"; // "이어서 하기"

const short = { httpOnly: true, sameSite: "lax" as const, path: "/", maxAge: 15 * 60 };

export type FormState = { error?: string } | null;

/** G1: phone number → a code. */
export async function askCode(_prev: FormState, formData: FormData): Promise<FormState> {
  const phone = normalizePhone(String(formData.get("phone") ?? ""));
  if (!phone) return { error: "전화번호 10자리를 넣어 주세요. 예: 404 555 0123" };
  // Tim 2026-12-12: no SMS service yet → a phone number alone would open anyone's stories.
  // Pilot customers come in by their own invite link (/i/<token>); only Tim (admin) may still log in by number here.
  if (smsTestMode() && !(await isAdmin())) return { error: "지금은 받으신 문자의 링크로만 들어오실 수 있어요." };
  let testCode: string | undefined;
  try {
    ({ testCode } = await sendLoginCode(phone));
  } catch (e) {
    return { error: e instanceof Error ? e.message : "확인 번호를 보내지 못했어요." };
  }
  const c = await cookies();
  // SMS test mode (no SMS service yet, Tim 2026-12-03): skip the code page and log in at once.
  // The site is behind the pilot code, and in test mode the code was shown on screen anyway.
  // When SMS_PROVIDER is set, testCode is undefined and the code page is used as before.
  if (testCode && (await verifyLoginCode(phone, testCode)) === "ok") {
    redirect(await afterLogin(phone, !!formData.get("back")));
  }
  c.set(PHONE, phone, short);
  if (testCode) c.set(TESTCODE, testCode, short);
  c.set(BACK, formData.get("back") ? "1" : "0", short);
  redirect("/start/code");
}

/**
 * DEC-039: a service and length picked on the first screen → that story and its payment. Otherwise coming back
 * (or has stories) → 내 이야기, and a first-timer without a choice → the choice on the first screen.
 */
async function afterLogin(phone: string, back: boolean) {
  const account = await db.account.findUniqueOrThrow({ where: { phone } });
  const c = await cookies();
  const choice = c.get(CHOICE_COOKIE)?.value;
  if (choice && !back) {
    c.delete(CHOICE_COOKIE);
    const [kind, , svc] = choice.split(":"); // kind:sec[:service:voice] (Tim 2026-12-11: the main page's menu)
    return (await startDraft(account.id, asKind(kind), serviceOf(svc)?.id)) ?? "/new";
  }
  // DEC-045: the first [시작하기] (or 🎤) → straight into a new story; coming back → where they have something to do
  const stories = await db.project.count({ where: { accountId: account.id } });
  if (!stories && !back) return (await startDraft(account.id)) ?? "/new";
  return homeFor(account.id);
}

/** G2: the 6 digits. First time → payment, coming back → 내 이야기. */
export async function checkCode(_prev: FormState, formData: FormData): Promise<FormState> {
  const c = await cookies();
  const phone = c.get(PHONE)?.value;
  if (!phone) redirect("/start");
  const r = await verifyLoginCode(phone, String(formData.get("code") ?? ""));
  if (r === "wrong") return { error: "번호가 맞지 않아요. 문자를 다시 봐 주세요." };
  if (r === "expired") return { error: "번호가 지났어요. [다시 보내기]를 눌러 주세요." };
  const back = c.get(BACK)?.value === "1";
  c.delete(TESTCODE);
  c.delete(BACK);
  redirect(await afterLogin(phone, back));
}

export async function resendCode() {
  const c = await cookies();
  const phone = c.get(PHONE)?.value;
  if (!phone) redirect("/start");
  const { testCode } = await sendLoginCode(phone);
  if (testCode) c.set(TESTCODE, testCode, short);
  redirect("/start/code?again=1");
}

async function needAccount() {
  const a = await currentAccount();
  if (!a) redirect("/start");
  return a;
}

/** G3: card or Apple Pay → the (fake, for now) checkout page. paymentId: the story's payment (pay at the end). */
export async function goCheckout(method: "card" | "wallet", kind: "one" | "bundle" = "one", paymentId?: string) {
  const a = await needAccount();
  const pay = paymentId ? await db.payment.findFirst({ where: { id: paymentId, accountId: a.id, status: "pending" } }) : await openPayment(a.id, kind);
  if (!pay) redirect("/my");
  redirect(`/pay/checkout?id=${pay.id}&m=${method}`);
}

/** The fake checkout page's button (DEC-018: no Stripe yet, no money moves). */
export async function fakePay(paymentId: string, method: string) {
  const a = await needAccount();
  const pay = await db.payment.findFirst({ where: { id: paymentId, accountId: a.id, status: "pending" } });
  if (!pay) redirect("/my");
  if (pay.kind !== "story") {
    // DEC-021 add-on: back to the story, which goes on from where it was
    const projectId = await applyAddon(pay.id, method === "wallet" ? "wallet" : "card");
    if ((pay.kind === "long" || pay.kind === "upgrade") && (await afterLongPaid(projectId))) after(() => startScenario(projectId));
    redirect(await linkFor(a.id, projectId));
  }
  // Tim 2026-12-03: the "고맙습니다 → 이야기 시작하기" page in between was confusing → straight into the story
  redirect(await markPaid(pay.id, method === "wallet" ? "wallet" : "card"));
}

/** Tim 2026-12-12: an invited pilot customer — the same as paying, at $0 and with no checkout page. */
export async function pilotPay(paymentId: string) {
  const a = await needAccount();
  if (!a.pilotFree) redirect(`/pay/checkout?id=${paymentId}&m=card`);
  const pay = await db.payment.findFirst({ where: { id: paymentId, accountId: a.id, status: "pending" } });
  if (!pay) redirect("/my");
  await db.payment.update({ where: { id: pay.id }, data: { amountCents: 0 } });
  if (pay.kind !== "story") {
    const projectId = await applyAddon(pay.id, "pilot");
    if ((pay.kind === "long" || pay.kind === "upgrade") && (await afterLongPaid(projectId))) after(() => startScenario(projectId));
    redirect(await linkFor(a.id, projectId));
  }
  redirect(await markPaid(pay.id, "pilot"));
}

/** 🎟 교회·단체에서 받은 번호. */
export async function useCoupon(_prev: FormState, formData: FormData): Promise<FormState> {
  const a = await needAccount();
  const code = String(formData.get("code") ?? "").trim().toUpperCase();
  const coupon = await findCoupon(code);
  if (!coupon) return { error: "이 번호는 쓸 수 없어요. 받으신 번호를 다시 봐 주세요." };
  const pay = await openPayment(a.id);
  const cents = await couponCents(coupon.percentOff);
  await db.payment.update({ where: { id: pay.id }, data: { amountCents: cents, couponCode: coupon.code } });
  if (cents === 0) {
    const link = await markPaid(pay.id, "coupon", { couponCode: coupon.code });
    redirect(`/pay/done?to=${encodeURIComponent(link)}`);
  }
  redirect(`/pay?coupon=${encodeURIComponent(coupon.org)}`);
}

/** 👪 자녀에게 결제 부탁하기: a link for the son or daughter (test mode: shown on screen). */
export async function askChild(_prev: FormState, formData: FormData): Promise<FormState> {
  const a = await needAccount();
  const phone = normalizePhone(String(formData.get("phone") ?? ""));
  if (!phone) return { error: "자녀분 전화번호 10자리를 넣어 주세요." };
  const pay = await openPayment(a.id);
  const link = await childPayLink(pay.id, phone);
  redirect(`/pay?sent=1&child=${encodeURIComponent(link)}`);
}

/** The son or daughter pays (fake checkout). Their parent finds the story under 내 이야기. */
export async function childPays(token: string) {
  const pay = await paymentByChildToken(token);
  if (!pay || pay.status !== "pending") redirect(`/pay/child/${token}?done=1`);
  await markPaid(pay.id, "child");
  redirect(`/pay/child/${token}?done=1`);
}

/** G5: [이어서 하기] — a fresh link for this browser. */
export async function continueStory(projectId: string) {
  const a = await needAccount();
  const p = await db.project.findFirst({ where: { id: projectId, accountId: a.id } });
  if (!p) redirect("/my");
  redirect(await linkFor(a.id, p.id));
}

/** Tim 2026-12-12: 내 영상 [지우기] — an unpaid or canceled story off the list (kept on the server). */
export async function hideMine(projectId: string) {
  const a = await needAccount();
  await hideStory(a.id, projectId);
  refresh();
}

export async function logout() {
  await clearCustomerCookie();
  redirect("/");
}

/**
 * 영상 리스트 [+ 새 이야기] (DEC-045): a new story opens at 1 대본 작성 at once — nothing to pick or pay first (DEC-043).
 * A story still being written → /new asks [이어서 하기] / [그만두고 새로 시작] first (one unpaid story at a time).
 */
export async function newStory() {
  const a = await needAccount();
  redirect((await startDraft(a.id)) ?? "/new");
}

/** DEC-050 ③: /new [찍어 둔 영상 편집하기] — starts at 영상 올리기. */
export async function newClips() {
  const a = await needAccount();
  redirect((await startDraft(a.id, "clips")) ?? "/new");
}

/** /new [그만두고 새로 시작]: the story being written is put aside (kept), and a new one starts. */
/** DEC-045 Q3: [다시 이어서 하기] on a story put aside (by the customer, or after 30 days). */
export async function resumeStory(projectId: string) {
  const a = await needAccount();
  const { resumeDraft } = await import("@/lib/drafts");
  const r = await resumeDraft(a.id, projectId);
  redirect(await linkFor(a.id, ("other" in r && r.other) || projectId));
}

export async function stopAndStart(projectId: string) {
  const a = await needAccount();
  await stopDraft(a.id, projectId);
  redirect((await startDraft(a.id)) ?? "/my");
}
