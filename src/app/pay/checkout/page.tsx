import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { redirect } from "next/navigation";
import { Shell } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import { db } from "@/lib/db";
import { ADDON_LABEL, currentAccountOnce, dollars, markPaid, paymentErased } from "@/lib/customer";
import { fakePay, pilotPay } from "../../start/actions";
import { checkoutUrl, stripeOn } from "@/lib/stripe";

/**
 * Fake checkout (DEC-018). Stands where the Stripe Checkout page will be.
 * Nothing is charged, nothing is sent anywhere, no card number is asked for.
 */
async function CheckoutInner({ searchParams }: PageProps<"/pay/checkout">) {
  const a = await currentAccountOnce();
  if (!a) redirect("/start");
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : "";
  const method = sp.m === "wallet" ? "wallet" : "card";
  const pay = await db.payment.findFirst({ where: { id, accountId: a.id, status: "pending" } });
  if (!pay || (await paymentErased(pay))) redirect("/my");
  if (a.pilotFree) {
    // Tim 2026-12-12: invited pilot customers never see the test checkout
    return (
      <Shell who="시범 고객" back="history">
        <h1>시범 고객이라 무료예요</h1>
        <div className="k-price">
          <div className="amt">
            <span>{pay.kind !== "story" ? ADDON_LABEL[pay.kind] ?? pay.kind : "이야기 한 편"}</span>
            <span>
              <s className="k-mute" style={{ fontSize: "calc(var(--fs) * .7)", marginRight: 6 }}>{dollars(pay.amountCents)}</s>무료
            </span>
          </div>
        </div>
        <form action={pilotPay.bind(null, pay.id)} className="k-stack" style={{ marginTop: 16 }}>
          <Submit>무료로 계속하기</Submit>
        </form>
      </Shell>
    );
  }
  // Tim 2026-12-14: Stripe connected → straight to Stripe's own payment page (card, Apple Pay, Google Pay)
  // a coupon that took it to $0 needs no card (Stripe cannot take $0)
  if (stripeOn() && pay.amountCents <= 0 && pay.kind === "story") redirect(await markPaid(pay.id, "coupon"));
  if (stripeOn()) redirect(await checkoutUrl(pay.id, a.phone, pay.kind === "story" && pay.projectId ? `/pay?id=${pay.id}` : "/my"));
  return (
    <Shell who="결제 (시험 화면)" back={pay.kind !== "story" ? "history" : `/pay?id=${pay.id}`}>
      <p className="k-warn">
        <b>시험용 가짜 결제 화면이에요.</b> 돈이 나가지 않고, 카드 번호도 받지 않아요. 나중에 이 자리에 Stripe 결제 화면이 들어가요.
      </p>
      <div className="k-price">
        <div className="amt">
          <span>SayAndKeep · {pay.kind !== "story" ? ADDON_LABEL[pay.kind] ?? pay.kind : `이야기 ${pay.stories > 1 ? `${pay.stories}편 묶음` : "한 편"}`}</span>
          <span>{dollars(pay.amountCents)}</span>
        </div>
        <p className="k-mute" style={{ margin: "6px 0 0" }}>{method === "wallet" ? "Apple Pay · Google Pay" : "카드"}</p>
      </div>
      <form action={fakePay.bind(null, pay.id, method)} className="k-stack" style={{ marginTop: 16 }}>
        <Submit>시험으로 결제하기</Submit>
      </form>
      {pay.kind === "story" && <a className="k-btn k-white" href={`/pay?id=${pay.id}`} style={{ marginTop: 10 }}>돌아가기</a>}
    </Shell>
  );
}

export default function Checkout(props: PageProps<"/pay/checkout">) {
  return (
    <Suspense fallback={<Opening />}>
      <CheckoutInner {...props} />
    </Suspense>
  );
}
