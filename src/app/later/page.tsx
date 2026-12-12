import { Suspense } from "react";
import Link from "next/link";
import { Opening, Shell } from "@/components/v9/Shell";
import { currentAccountOnce } from "@/lib/customer";

/** "나중에 이어서 할게요": everything is saved; how to come back (most customers finish over several visits). */
async function LaterInner() {
  const a = await currentAccountOnce();
  return (
    <Shell who="SayAndKeep" back="history" foot={<Link className="k-btn k-primary" href={a ? "/my" : "/"}>{a ? "내 이야기로" : "처음으로"}</Link>}>
      <div className="k-wait" style={{ paddingTop: 10 }}>
        <div className="big">💾</div>
        <h1>잘 저장됐어요</h1>
        <p>여기까지 하신 것은 모두 저장돼 있어요. 언제든 다시 오시면 하던 곳부터 이어서 하실 수 있어요.</p>
      </div>
      <div className="k-card">
        <b style={{ display: "block" }}>다시 오실 때</b>
        {a ? (
          <ol style={{ margin: "8px 0 0", paddingLeft: 22 }}>
            <li>이 휴대폰에서 <b>sayandkeep.com</b>을 여세요.</li>
            <li>첫 화면의 <b>[이어서 하기]</b>를 누르세요.</li>
          </ol>
        ) : (
          <p style={{ margin: "8px 0 0" }}>받으신 링크를 다시 누르시면 하던 곳부터 이어져요.</p>
        )}
        {a && <p className="k-mute k-small" style={{ margin: "10px 0 0" }}>이 휴대폰에서는 1년 동안 로그인이 그대로예요. 다른 휴대폰에서는 전화번호와 문자 번호를 한 번 더 넣으시면 돼요.</p>}
      </div>
      <div className="k-card">
        <b style={{ display: "block" }}>휴대폰 첫 화면에 놓아 두면 더 쉬워요</b>
        <p className="k-mute" style={{ margin: "8px 0 0" }}>
          아이폰: 아래 가운데 [공유] → [홈 화면에 추가]
          <br />
          안드로이드: 오른쪽 위 [⋮] → [홈 화면에 추가]
        </p>
      </div>
    </Shell>
  );
}

export default function Later() {
  return (
    <Suspense fallback={<Opening />}>
      <LaterInner />
    </Suspense>
  );
}
