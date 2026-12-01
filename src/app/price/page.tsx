import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import Link from "next/link";
import { Shell } from "@/components/v9/Shell";
import { BUNDLE_STORIES, bundleCents, CLIP_PACK, clipsCents, dollars, INCLUDED, launchCents, launchLeft, longCents, priceCents } from "@/lib/customer";

/** H3 — price. Open to everyone. The amount comes from PRICE_CENTS (Tim decides). */
async function PriceInner() {
  const left = await launchLeft();
  return (
    <Shell who="SayAndKeep" back="/" foot={<Link className="k-btn k-primary" href="/start">시작하기</Link>}>
      <h1>가격</h1>
      <div className="k-price">
        <div className="amt">
          <span>YouTube 영상 한 편</span>
          <span>
            {left > 0 && <s className="k-mute" style={{ fontSize: "calc(var(--fs) * .7)", marginRight: 6 }}>{dollars(priceCents())}</s>}
            {dollars(left > 0 ? Math.min(launchCents(), priceCents()) : priceCents())}
          </span>
        </div>
        <ul style={{ margin: "8px 0 0", paddingLeft: 20 }} className="k-mute">
          {INCLUDED.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </div>
      <p style={{ marginTop: 14 }}>
        시작할 때 <b>한 번</b> 내세요. 더 내는 돈은 직접 고르실 때만이에요.
      </p>
      <ul className="k-mute" style={{ margin: "0 0 8px", paddingLeft: 20 }}>
        <li>이야기가 3분보다 길면: 6분까지 {dollars(longCents())} 더</li>
        <li>움직이는 장면을 더 넣고 싶으면: {CLIP_PACK}개에 {dollars(clipsCents())}</li>
      </ul>
      <p className="k-mute">글로 만들기 전에 그만두시면 모두 돌려 드려요.</p>
      {left > 0 && <p className="k-note">시작 기념가예요. 처음 {left}분 남았어요.</p>}
      <p className="k-mute">이야기 {BUNDLE_STORIES}편 묶음은 {dollars(bundleCents())}이에요 (12개월 안에).</p>
      <p className="k-mute">교회·단체에서 받은 번호가 있으시면 더 싸게 시작하세요.</p>
      <Link className="k-link" href="/" style={{ display: "block", textAlign: "center", marginTop: 14 }}>처음으로</Link>
    </Shell>
  );
}

export default function Price() {
  return (
    <Suspense fallback={<Opening />}>
      <PriceInner />
    </Suspense>
  );
}
