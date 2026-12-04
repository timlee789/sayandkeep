import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { redirect } from "next/navigation";
import { GateDots, Shell } from "@/components/v9/Shell";
import { currentAccount, dollars, openPayment, priceCents, storyPrice } from "@/lib/customer";
import { db } from "@/lib/db";
import { goCheckout } from "../start/actions";

/** G3 — payment for one story (DEC-017). Stripe later; the checkout is a fake page for now (DEC-018). */
async function PayInner({ searchParams }: PageProps<"/pay">) {
  const a = await currentAccount();
  if (!a) redirect("/start");
  const sp = await searchParams;
  const pay = await openPayment(a.id);
  const price = await storyPrice();
  const stories = await db.project.count({ where: { accountId: a.id } });
  return (
    <Shell who="시작하기" back={stories ? "/my" : "/"}>
      <GateDots n={2} />
      <h1>이야기 한 편을 시작할게요</h1>
      <div className="k-price">
        <div className="amt">
          <span>YouTube 영상 한 편</span>
          <span>
            {pay.amountCents < priceCents() && <s className="k-mute" style={{ fontSize: "calc(var(--fs) * .7)", marginRight: 6 }}>{dollars(priceCents())}</s>}
            {dollars(pay.amountCents)}
          </span>
        </div>
        {price.launch && !pay.couponCode && <p className="k-note" style={{ marginBottom: 0 }}>시작 기념가예요. 처음 {price.left}분 남았어요.</p>}
        <p className="k-mute" style={{ margin: "6px 0 0" }}>영상 3분까지 · 글 다듬기 · 고르신 그림체로 장면 그림 · 성우 목소리</p>
        <p className="k-mute k-small" style={{ margin: "4px 0 0" }}>이야기가 3분보다 길어지면 그때 여쭤 볼게요.</p>
        {pay.couponCode && typeof sp.coupon === "string" && (
          <p className="k-note" style={{ marginBottom: 0 }}>‘{sp.coupon}’ 번호를 넣었어요.</p>
        )}
      </div>
      {/* Design v4 A1 (COPY-주인공닮음 v2): there is no separate consent screen yet — these lines sit above the pay button. */}
      <div className="k-note">
        <b>시작하시면 이렇게 해요</b>
        말씀은 녹음해서 AI가 글로 옮겨요. 말씀에 없는 내용은 지어내지 않아요.
        <br />
        영상은 사진이 아니라 그림으로 만들어요. 영상 속 인물은 그림이며, 실제 얼굴과 다를 수 있어요.
        <br />
        사진 한 장은 그림 속 주인공 모습을 정하는 데만 쓰고, 영상을 받으신 뒤 지워요.
      </div>
      {/* Tim 2026-12-03: card only. Apple/Google Pay, church coupon, child pays and the 3-story bundle are hidden
          (the code behind them stays; put the buttons back here to bring them back). */}
      <form action={goCheckout.bind(null, "card", "one")} style={{ marginTop: 16 }}>
        <button className="k-btn k-primary">💳 카드로 내기</button>
      </form>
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
