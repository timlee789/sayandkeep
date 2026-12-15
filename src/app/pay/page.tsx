import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { PICTURE_HOURS_WORD } from "@/lib/hours";
import { EDIT_FIX_CENTS, EDIT_HOURS, FREE_EDIT_FIXES } from "@/lib/clips/common";
import { FIX_RULE } from "@/lib/extras";
import { redirect } from "next/navigation";
import { Shell } from "@/components/v9/Shell";
import { currentAccountOnce, dollars, linkFor, scriptSecOf } from "@/lib/customer";
import { SheetButton, Submit } from "@/components/v9/Client";
import { Icon } from "@/components/v9/Icons";
import { db } from "@/lib/db";
import { KIND_NAME, KIND_POINTS, asKind, minutes, priceOf } from "@/lib/price";

// the names on 4 영상 준비 (7-step stories)
// Tim 2026-12-11: the same names as the main page's three services
const STEP4_NAME = { pictures: "이야기 그림 영상", talking: "내가 말하는 영상", clips: "영상·사진 편집" } as const;
import { showMinutes } from "@/lib/story";
import { goCheckout, pilotPay } from "../start/actions";
import { oneStep } from "@/lib/oneStep";
import { serviceTag } from "@/lib/services";

/**
 * G3 — payment. DEC-039 (Tim 2026-12-04): a new story is paid first, right after the service and length are
 * chosen, and it says plainly that until the pictures start it can be canceled for a full refund.
 * Older stories (made before DEC-039) still pay here at their last check (status look_confirm).
 * Opened with ?id=<payment>. Stripe later; fake checkout for now (DEC-018).
 */
async function PayInner({ searchParams }: PageProps<"/pay">) {
  const a = await currentAccountOnce();
  if (!a) redirect("/start");
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : "";
  const pay = id ? await db.payment.findFirst({ where: { id, accountId: a.id, kind: "story", projectId: { not: null } } }) : null;
  if (!pay?.projectId) redirect("/my");
  const project = await db.project.findUniqueOrThrow({ where: { id: pay.projectId } });
  if (project.erasedAt) redirect("/my"); // erased: nothing to pay, and its link is gone
  if (pay.status === "paid") redirect(await linkFor(a.id, pay.projectId));
  if (project.canceledAt) redirect("/my");
  const kind = asKind(project.videoKind);
  const price = await priceOf(kind, project.targetSec);
  const atEnd = project.status === "look_confirm"; // an older story, paid just before making
  // Tim 2026-12-11 이야기 넣기: the story page opens this page by itself, so ‹ 이전 goes to 영상 리스트 (no loop)
  // D10 (Tim 2026-12-13): an edit goes back to its questions (it went to /new before)
  const back = kind === "clips" ? await linkFor(a.id, project.id) : atEnd && oneStep(project) && project.videoKind !== "talking" ? "/my" : atEnd ? await linkFor(a.id, project.id) : "/new";
  // B4 (Tim 2026-12-13): the real length of the script (it said "대본 3분" for a 26-second one) and the script itself
  const scriptSec = project.steps7 && kind !== "clips" ? await scriptSecOf(project.id) : 0;
  const script = scriptSec
    ? await db.draft.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } })
    : null;
  return (
    <Shell who={a.pilotFree ? "시작하기" : "결제"} back={back} service={serviceTag(project)}>
      <h1>{atEnd ? "이제 영상을 만들어 드릴게요" : `${a.pilotFree ? "" : "결제하고 "}${kind === "clips" ? "편집을" : "이야기를"} 시작해요`}</h1>
      <div className="k-price">
        <div className="amt">
          <span>
            {project.steps7 ? STEP4_NAME[kind] : KIND_NAME[kind]} 한 편 · {kind === "clips" ? "3분까지" : project.steps7 ? (scriptSec ? `대본 ${showMinutes(scriptSec)}쯤` : "3분까지") : `${minutes(project.targetSec)}분까지`}
          </span>
          <span>
            {!project.steps7 && pay.amountCents < price.list && <s className="k-mute" style={{ fontSize: "calc(var(--fs) * .7)", marginRight: 6 }}>{dollars(price.list)}</s>}
            {a.pilotFree ? (
              <>
                <s className="k-mute" style={{ fontSize: "calc(var(--fs) * .7)", marginRight: 6 }}>{dollars(pay.amountCents)}</s>무료
              </>
            ) : (
              dollars(pay.amountCents)
            )}
          </span>
        </div>
        {project.topic && <p className="k-mute" style={{ margin: "6px 0 0" }}>‘{project.topic}’</p>}
        {script && script.paragraphs.length > 0 && (
          // Tim 2026-12-15: a real button (it was a small text with a triangle)
          <div style={{ marginTop: 14 }}>
            <SheetButton label={<><Icon name="book" /> 대본 보기</>}>
              <h3>{script.title || project.topic || "이야기"}</h3>
              <div className="k-text">
                {script.paragraphs.map((x) => (
                  <p key={x.id}>{x.text}</p>
                ))}
              </div>
            </SheetButton>
          </div>
        )}
        {!project.steps7 && price.launch && !pay.couponCode && <p className="k-note" style={{ marginBottom: 0 }}>시작 기념가예요. 앞으로 {price.left}명까지 이 값이에요.</p>}
        {!project.steps7 && <p className="k-mute" style={{ margin: "6px 0 0" }}>{KIND_POINTS[kind].join(" · ")} · YouTube 올릴 준비</p>}
      </div>
      {kind === "clips" ? (
        // DEC-050 ③ 영상 편집
        <ol className="k-points">
          <li>올리신 영상과 사진에서 좋은 장면만 골라, 찍은 순서대로 이어요. 고르신 곳은 모두 넣어요.</li>
          {a.pilotFree ? (
            <li>완성 길이는 최대 20분이에요. 편집본에서 길이를 보시고 확정하세요.</li>
          ) : (
            <li>값은 완성 길이로 정해요. 3분까지는 지금 내시는 {dollars(pay.amountCents)}, 1분 늘 때마다 $2(최대 20분). 늘어난 분은 편집본을 확정할 때 정해지고, 완성 때 저장된 카드로 받아요. 3분보다 짧아도 값은 같아요.</li>
          )}
          <li>배경 음악만 넣은 편집본을 먼저 보내 드려요. {EDIT_HOURS}시간 안에 봐 주세요.</li>
          <li>{a.pilotFree ? "편집본은 고쳐 달라고 하시면 다시 만들어요. 시범 기간이라 무료예요." : <>편집본은 {FREE_EDIT_FIXES}번까지 무료로 다시 만들어요. 그 뒤로는 한 번에 {dollars(EDIT_FIX_CENTS)}씩 더해지고, 완성 때 한 번에 받아요.</>}</li>
          <li>완성 영상은 배경 음악만 들어가요. 원하시면 내 목소리나 성우 목소리를 넣을 수 있어요(넣을 말은 직접 정하세요). 값은 같아요.</li>
          <li>{a.pilotFree ? "시작하면 바로 영상을 보기 시작해요." : "결제하면 바로 영상을 보기 시작해서, 취소는 할 수 없어요."}</li>
          <li>영상을 받으신 뒤 30일이 지나면 올리신 원본은 지워요.</li>
        </ol>
      ) : project.steps7 ? (
        // Tim 2026-12-06: "말이 너무 많아요 … 1. , 2. , 3. 이런식으로 Point by Point 로 간략하게"
        <ol className="k-points">
          <li>말씀과 글에 있는 내용으로만 만들어요.</li>
          <li>
            {kind === "talking"
              ? `내 사진이 ${project.narrationVoice === "typecast" ? "성우 목소리" : "내 목소리"}로 말하는 모습을 AI로 만들어요.`
              : "장면마다 그림으로 보여 드려요."}
          </li>
          {/* Tim 2026-12-15: when the pictures come and the text message are said on the waiting screen (MakingWait), after the start */}
          {kind === "talking" && (
            <>
              <li>말하는 모습이 준비되면 영상에 넣을 사진을 여쭤 봐요. 그다음 영상을 만들어 보여 드려요.</li>
              <li>다 되면 이 사이트 화면에 나오고, 문자로도 알려 드려요.</li>
            </>
          )}
          {/* Tim 2026-12-12: pilot customers pay nothing → no refund or extra-charge lines */}
          {!a.pilotFree && (
            <>
              <li>그림을 만들기 시작하기 전에는 취소하고 전액 돌려받을 수 있어요.</li>
              {/* DEC-043: the card is kept; fixes past the free ones are charged once, when the video is done (a text first) */}
              <li>{FIX_RULE}이에요.</li>
              {/* Tim 2026-12-06: say plainly that fixes past the free ones add a small charge, so the total can grow */}
              <li>
                무료보다 더 고치시면 그만큼 더해져 금액이 늘어날 수 있어요. 완성 때 한 번에 받고, 먼저
                문자로 알려 드려요.
              </li>
            </>
          )}
        </ol>
      ) : (
        <>
          <div className="k-note">
            <b>취소하면 전액 돌려 드려요</b>
            그림이나 영상을 만들기 시작하기 전에는 언제든 이야기 화면 맨 아래 [취소하고 전액 돌려받기]로 취소하실 수 있어요.
            <br />
            이야기를 다 쓰시면 영상이 대략 몇 분이 될지 알려 드려요. 고르신 길이보다 길면 길이를 늘리거나(차액만), 두 편으로 나누거나, 줄일 수
            있어요.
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
        </>
      )}
      {a.pilotFree ? (
        // Tim 2026-12-12: invited pilot customers — free, fixes included, no card
        <>
          <p className="k-note">
            <b>시범 고객이라 모두 무료예요</b>
            카드도 받지 않아요. 고치기도 무료예요. 다 보신 뒤 느끼신 점을 들려주시면 큰 도움이 돼요.
          </p>
          <form action={pilotPay.bind(null, pay.id)} style={{ marginTop: 16 }}>
            {/* A10 (Tim 2026-12-13): shows "잠시만요…" while it starts, so it is not pressed again */}
            <Submit>무료로 시작하기</Submit>
          </form>
        </>
      ) : (
        /* Tim 2026-12-03: card only. Apple/Google Pay, church coupon and child pays are hidden (the code stays). */
        <form action={goCheckout.bind(null, "card", "one", pay.id)} style={{ marginTop: 16 }}>
          <Submit>💳 카드로 {dollars(pay.amountCents)} 내기</Submit>
        </form>
      )}
      {/* Tim 2026-12-12: what we do with voices, photos and stories, said before starting */}
      <p className="k-mute k-small" style={{ textAlign: "center", marginTop: 12 }}>
        시작하시면 <a href="/privacy">개인정보 안내</a>와 <a href="/promise">우리의 약속</a>대로 다뤄요.
      </p>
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
