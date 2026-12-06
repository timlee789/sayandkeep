import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { PICTURE_HOURS_WORD } from "@/lib/hours";
import { redirect } from "next/navigation";
import { Shell } from "@/components/v9/Shell";
import { currentAccount, dollars, linkFor } from "@/lib/customer";
import { db } from "@/lib/db";
import { KIND_NAME, KIND_POINTS, asKind, minutes, priceOf } from "@/lib/price";
import { showMinutes } from "@/lib/story";
import { goCheckout } from "../start/actions";

/**
 * G3 — payment. DEC-039 (Tim 2026-12-04): a new story is paid first, right after the service and length are
 * chosen, and it says plainly that until the pictures start it can be canceled for a full refund.
 * Older stories (made before DEC-039) still pay here at their last check (status look_confirm).
 * Opened with ?id=<payment>. Stripe later; fake checkout for now (DEC-018).
 */
async function PayInner({ searchParams }: PageProps<"/pay">) {
  const a = await currentAccount();
  if (!a) redirect("/start");
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : "";
  const pay = id ? await db.payment.findFirst({ where: { id, accountId: a.id, kind: "story", projectId: { not: null } } }) : null;
  if (!pay?.projectId) redirect("/my");
  if (pay.status === "paid") redirect(await linkFor(a.id, pay.projectId));
  const project = await db.project.findUniqueOrThrow({ where: { id: pay.projectId } });
  if (project.canceledAt) redirect("/my");
  const kind = asKind(project.videoKind);
  const price = await priceOf(kind, project.targetSec);
  const atEnd = project.status === "look_confirm"; // an older story, paid just before making
  const back = atEnd ? await linkFor(a.id, project.id) : "/new";
  return (
    <Shell who="결제" back={back}>
      <h1>{atEnd ? "이제 영상을 만들어 드릴게요" : "결제하고 이야기를 시작해요"}</h1>
      <div className="k-price">
        <div className="amt">
          <span>
            {KIND_NAME[kind]} 한 편 · {project.steps7 ? `대본 ${showMinutes(project.paidSec ?? project.targetSec)}` : `${minutes(project.targetSec)}분까지`}
          </span>
          <span>
            {!project.steps7 && pay.amountCents < price.list && <s className="k-mute" style={{ fontSize: "calc(var(--fs) * .7)", marginRight: 6 }}>{dollars(price.list)}</s>}
            {dollars(pay.amountCents)}
          </span>
        </div>
        {project.topic && <p className="k-mute" style={{ margin: "6px 0 0" }}>‘{project.topic}’</p>}
        {!project.steps7 && price.launch && !pay.couponCode && <p className="k-note" style={{ marginBottom: 0 }}>시작 기념가예요. 앞으로 {price.left}명까지 이 값이에요.</p>}
        <p className="k-mute" style={{ margin: "6px 0 0" }}>{KIND_POINTS[kind].join(" · ")} · YouTube 올릴 준비</p>
      </div>
      <div className="k-note">
        <b>취소하면 전액 돌려 드려요</b>
        그림이나 영상을 만들기 시작하기 전에는 언제든 이야기 화면 맨 아래 [취소하고 전액 돌려받기]로 취소하실 수 있어요.
        <br />
        {project.steps7 ? (
          // DEC-043: the card is kept; fixes past the free ones are charged once, when the video is done (a text first)
          <>카드는 저장해 두어요. 무료 고치기를 넘으면 완성 때 한 번에 받아요(먼저 문자로 알려 드려요).</>
        ) : (
          <>
            이야기를 다 쓰시면 영상이 대략 몇 분이 될지 알려 드려요. 고르신 길이보다 길면 길이를 늘리거나(차액만), 두 편으로 나누거나, 줄일 수
            있어요.
          </>
        )}
      </div>
      {/* Design v4 A1 (COPY-주인공닮음 v2): there is no separate consent screen yet — these lines sit above the pay button. */}
      <div className="k-note">
        <b>이렇게 만들어요</b>
        말씀과 글로만 만들어요. 말씀에 없는 내용은 지어내지 않아요.
        <br />
        {kind === "talking" ? (
          <>
            보내 주신 사진 한 장으로, 고객님 얼굴이 고객님 목소리에 맞춰 말하는 모습을 AI로 만들어요. 배경은 사진 같은 그림이에요.
            <br />
            목소리는 대본을 30초씩 읽어 녹음해 주시거나, ‘말씀 그대로’ 글이면 처음 녹음을 그대로 써요. 마지막 확인 때 고르세요.
          </>
        ) : (
          <>
            영상은 사진이 아니라 그림으로 만들어요. 영상 속 인물은 그림이며, 실제 얼굴과 다를 수 있어요.
            <br />
            사진 한 장은 그림 속 주인공 모습을 정하는 데만 쓰고, 영상을 받으신 뒤 지워요.
          </>
        )}
        <br />
        장면 그림을 먼저 문자로 보여 드려요. {PICTURE_HOURS_WORD} 안에 보시고 확인해 주세요(말씀이 없으시면 그대로 만들어요). 완성 뒤에는 확인하신 그림·이야기와 다르게 나온 곳만 고쳐 드려요.
      </div>
      {/* Tim 2026-12-03: card only. Apple/Google Pay, church coupon and child pays are hidden (the code stays). */}
      <form action={goCheckout.bind(null, "card", "one", pay.id)} style={{ marginTop: 16 }}>
        <button className="k-btn k-primary">💳 카드로 {dollars(pay.amountCents)} 내기</button>
      </form>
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
