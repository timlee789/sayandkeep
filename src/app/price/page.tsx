import Link from "next/link";
import { Shell } from "@/components/v9/Shell";
import { dollars, INCLUDED, priceCents } from "@/lib/customer";

/** H3 — price. Open to everyone. The amount comes from PRICE_CENTS (Tim decides). */
export default function Price() {
  return (
    <Shell who="SayAndKeep" foot={<Link className="k-btn k-primary" href="/start">시작하기</Link>}>
      <h1>가격</h1>
      <div className="k-price">
        <div className="amt">
          <span>YouTube 영상 한 편</span>
          <span>{dollars(priceCents())}</span>
        </div>
        <ul style={{ margin: "8px 0 0", paddingLeft: 20 }} className="k-mute">
          {INCLUDED.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </div>
      <p style={{ marginTop: 14 }}>
        시작할 때 <b>한 번</b> 내시면 그 뒤에 더 내는 돈은 없어요.
      </p>
      <p className="k-mute">글로 만들기 전에 그만두시면 모두 돌려 드려요.</p>
      <p className="k-mute">교회·단체에서 받은 번호가 있으시면 그 번호로 시작하세요.</p>
      <Link className="k-link" href="/" style={{ display: "block", textAlign: "center", marginTop: 14 }}>처음으로</Link>
    </Shell>
  );
}
