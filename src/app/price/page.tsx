import { Suspense } from "react";
import { Opening, Shell } from "@/components/v9/Shell";
import { PriceTable } from "@/components/v9/ServiceMenu";
import { currentAccountOnce } from "@/lib/customer";
import { FIX_RULE } from "@/lib/extras";

/**
 * H3 — price. Open to everyone. DEC-038/039 (Tim 2026-12-04).
 * 시니어 UI 3단계 (Tim 2026-12-18, 검토 우리의 약속·가격): in the same frame and clothes as every screen, with the services'
 * names of today (it still said "그림 영상" and showed the old two-service table) and "무료" for a pilot customer.
 */
async function PriceInner() {
  const a = await currentAccountOnce();
  return (
    <Shell who="가격" back="/?home=1">
      <h1>가격</h1>
      <PriceTable pilot={Boolean(a?.pilotFree)} />
      <ul className="k-points k-dots" style={{ marginTop: 18 }}>
        <li>영상 값은 완성될 길이로 정해요. 결제하시기 전에 값을 먼저 보여 드려요.</li>
        <li>영상·사진 편집은 시작할 때 3분 값을 내시고, 더 길어진 만큼은 편집본을 확인하실 때 더해요.</li>
        <li>{FIX_RULE}이에요.</li>
        <li>이야기 영상은 장면 그림을 그리기 전에는 언제든 전액 돌려 드려요. 영상·사진 편집은 시작하면 취소할 수 없어요.</li>
      </ul>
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
