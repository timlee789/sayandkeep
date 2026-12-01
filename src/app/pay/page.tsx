import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { redirect } from "next/navigation";
import { GateDots, Shell } from "@/components/v9/Shell";
import { SheetButton } from "@/components/v9/Client";
import { ChildForm, CouponForm } from "@/components/v9/Forms";
import { currentAccount, dollars, openPayment } from "@/lib/customer";
import { goCheckout } from "../start/actions";

/** G3 — payment for one story (DEC-017). Stripe later; the checkout is a fake page for now (DEC-018). */
async function PayInner({ searchParams }: PageProps<"/pay">) {
  const a = await currentAccount();
  if (!a) redirect("/start");
  const sp = await searchParams;
  const pay = await openPayment(a.id);
  const child = typeof sp.child === "string" ? sp.child : null;
  return (
    <Shell
      who="시작하기"
      foot={
        <form action={goCheckout.bind(null, "wallet")}>
          <button className="k-btn k-black">Apple Pay · Google Pay로 내기</button>
        </form>
      }
    >
      <GateDots n={2} />
      <h1>이야기 한 편을 시작할게요</h1>
      <div className="k-price">
        <div className="amt">
          <span>YouTube 영상 한 편</span>
          <span>{dollars(pay.amountCents)}</span>
        </div>
        <p className="k-mute" style={{ margin: "6px 0 0" }}>글 다듬기 · 장면 그림 · 성우 목소리 · 영상</p>
        {pay.couponCode && typeof sp.coupon === "string" && (
          <p className="k-note" style={{ marginBottom: 0 }}>‘{sp.coupon}’ 번호를 넣었어요.</p>
        )}
      </div>
      {child && (
        <div className="k-note">
          <b>자녀분께 보냈어요</b>
          자녀분이 내시면 [이어서 하기]로 바로 시작하실 수 있어요.
          <p className="k-small" style={{ margin: "6px 0 0" }}>
            (시험 모드: 문자 대신 이 링크를 쓰세요 — <a className="k-link" href={child}>자녀분 결제 화면</a>)
          </p>
        </div>
      )}
      <div className="k-stack" style={{ marginTop: 12 }}>
        <form action={goCheckout.bind(null, "card")}>
          <button className="k-btn k-white">💳 카드로 내기</button>
        </form>
        <SheetButton label="🎟 교회·단체에서 받은 번호가 있어요">
          <CouponForm />
        </SheetButton>
        <SheetButton label="👪 자녀에게 결제 부탁하기">
          <ChildForm />
        </SheetButton>
      </div>
      <p className="k-mute" style={{ marginTop: 14 }}>글로 만들기 전에 그만두시면 모두 돌려 드려요.</p>
    </Shell>
  );
}

export default function Pay(props: PageProps<"/pay">) {
  return (
    <Suspense fallback={<Opening />}>
      <PayInner {...props} />
    </Suspense>
  );
}
