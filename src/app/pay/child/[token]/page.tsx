import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { Shell } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import { db } from "@/lib/db";
import { dollars, paymentByChildToken, showPhone } from "@/lib/customer";
import { childPays } from "../../../start/actions";

/** The page a son or daughter opens from the text message. Fake checkout for now (DEC-018). */
async function ChildPayInner({ params, searchParams }: PageProps<"/pay/child/[token]">) {
  const { token } = await params;
  const done = (await searchParams).done === "1";
  const pay = await paymentByChildToken(token);
  if (!pay) {
    return (
      <Shell who="SayAndKeep" back="history">
        <h1>이 링크는 쓸 수 없어요</h1>
      </Shell>
    );
  }
  const account = await db.account.findUniqueOrThrow({ where: { id: pay.accountId } });
  if (done || pay.status === "paid") {
    return (
      <Shell who="SayAndKeep" back="history">
        <div className="k-wait">
          <div className="big">✅</div>
          <h1>고맙습니다</h1>
          <p>부모님({showPhone(account.phone)})께서 [이어서 하기]로 바로 시작하실 수 있어요.</p>
        </div>
      </Shell>
    );
  }
  return (
    <Shell who="SayAndKeep" back="history">
      <h1>부모님의 이야기 영상 값을 내 주세요</h1>
      <p className="k-mute">{showPhone(account.phone)} 님이 부탁하셨어요.</p>
      <div className="k-price">
        <div className="amt">
          <span>YouTube 영상 한 편</span>
          <span>{dollars(pay.amountCents)}</span>
        </div>
      </div>
      <p className="k-warn">
        <b>시험용 가짜 결제 화면이에요.</b> 돈이 나가지 않아요. 나중에 Stripe 결제 화면이 들어가요.
      </p>
      <form action={childPays.bind(null, token)} className="k-stack" style={{ marginTop: 12 }}>
        <Submit>시험으로 결제하기</Submit>
      </form>
    </Shell>
  );
}

export default function ChildPay(props: PageProps<"/pay/child/[token]">) {
  return (
    <Suspense fallback={<Opening />}>
      <ChildPayInner {...props} />
    </Suspense>
  );
}
