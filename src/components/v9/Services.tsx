import { dollars } from "@/lib/customer";
import { KIND_LINE, KIND_NAME, KIND_POINTS, LENGTHS, VIDEO_KINDS, minutes, priceTable } from "@/lib/price";

/**
 * DEC-038/039 (Tim 2026-12-04): the two services side by side on the first screen, each with its sample video
 * (empty until Tim has them), what it is, and the three lengths with their prices. A length button goes to
 * /api/choose, which remembers the choice through the login and opens the payment.
 */
export async function ServiceChooser({ id = "choose" }: { id?: string }) {
  const { table, left } = await priceTable();
  return (
    <section id={id} className="svc" aria-label="영상 고르기">
      <h2>어떤 영상으로 만들까요?</h2>
      <p className="svc-sub">견본을 보시고 고르세요. 길이는 이야기를 다 쓰신 뒤 다시 알려 드려요.</p>
      <div className="svc-grid">
        {VIDEO_KINDS.map((k) => (
          <article key={k} className="svc-card">
            {/* Tim: "아직 준비가 안 되었으니 빈 영상으로 둘 것" — the sample goes here later (public/samples/<kind>.mp4) */}
            <div className="svc-video" role="img" aria-label={`${KIND_NAME[k]} 견본 영상 (준비 중)`}>
              <span className="svc-play" aria-hidden>
                ▶
              </span>
              <span>견본 영상 준비 중</span>
            </div>
            <h3>{KIND_NAME[k]}</h3>
            <p className="svc-line">{KIND_LINE[k]}</p>
            <ul>
              {KIND_POINTS[k].map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <div className="svc-len">
              {LENGTHS.map((sec, i) => {
                const p = table[k][i];
                return (
                  <a key={sec} className="svc-btn" href={`/api/choose?kind=${k}&sec=${sec}`}>
                    <b>{minutes(sec)}분까지</b>
                    <span>
                      {p.cents < p.list && <s>{dollars(p.list)}</s>} {dollars(p.cents)}
                    </span>
                  </a>
                );
              })}
            </div>
          </article>
        ))}
      </div>
      {left > 0 && <p className="svc-gold">시작 기념가 · 앞으로 {left}명까지 이 값이에요</p>}
      <p className="svc-refund">
        결제하고 시작해요. <b>그림이나 영상을 만들기 시작하기 전에는 언제든 취소하실 수 있고, 전액 돌려 드려요.</b>
      </p>
    </section>
  );
}
