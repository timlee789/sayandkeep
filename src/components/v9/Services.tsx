import { dollars } from "@/lib/customer";
import { KIND_LINE, KIND_NAME, KIND_POINTS, LENGTHS, VIDEO_KINDS, minutes, priceTable } from "@/lib/price";

/**
 * DEC-038/039 (Tim 2026-12-04): the two services side by side on the first screen, each with its sample video
 * (empty until Tim has them), what it is, and the prices of the three lengths.
 * DEC-042 D4 (설계 2-1): one button per service — the kind only. It starts at the 3-minute price; the length is
 * asked once the story is told (scenario_length: pay the difference, two videos, or shorter).
 * The button goes to /api/choose, which remembers the choice through the login and opens the payment.
 * DEC-042 D7 (설계 1-5): the sample videos are Tim's own dawn story — ① C20 (first 50 s, ends on a
 * sentence) and ② C35 (its whole 34-second story; the test video repeats it after that). Files in
 * public/samples, copies on the Work drive in 10_Projects/5_SayAndKeep/Site_Samples/07_Final.
 */
const SAMPLES: Record<(typeof VIDEO_KINDS)[number], { src: string; poster: string; says: string }> = {
  pictures: { src: "/samples/pictures.mp4", poster: "/samples/pictures.jpg", says: "견본 · 팀(Tim)의 새벽 이야기 · 50초" },
  talking: { src: "/samples/talking.mp4", poster: "/samples/talking.jpg", says: "견본 · 팀(Tim)이 직접 말해요 · 34초" },
};
/** 설계 1-8: why ② costs more, in one line */
const WHY: Partial<Record<(typeof VIDEO_KINDS)[number], string>> = { talking: "고객님 얼굴과 목소리로 만들어요 — 한 장면씩 맞춰 만들어 값이 달라요." };
export async function ServiceChooser({ id = "choose" }: { id?: string }) {
  const { table, left } = await priceTable();
  return (
    <section id={id} className="svc" aria-label="영상 고르기">
      <h2>어떤 영상으로 만들까요?</h2>
      <p className="svc-sub">견본을 보시고 종류만 고르세요. 길이는 이야기를 다 하신 뒤 알려 드려요.</p>
      <div className="svc-grid">
        {VIDEO_KINDS.map((k) => (
          <article key={k} className="svc-card">
            <video className="svc-video svc-sample" controls playsInline preload="none" poster={SAMPLES[k].poster} aria-label={`${KIND_NAME[k]} 견본 영상`}>
              <source src={SAMPLES[k].src} type="video/mp4" />
            </video>
            <p className="svc-says">{SAMPLES[k].says}</p>
            <h3>{KIND_NAME[k]}</h3>
            <p className="svc-line">{KIND_LINE[k]}</p>
            <ul>
              {KIND_POINTS[k].map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            {WHY[k] && <p className="svc-why">{WHY[k]}</p>}
            <p className="svc-prices">
              {LENGTHS.map((sec, i) => {
                const p = table[k][i];
                return (
                  <span key={sec}>
                    {i > 0 && " · "}
                    {minutes(sec)}분 {i === 0 ? <b>{dollars(p.cents)}</b> : dollars(p.cents)}
                    {i === 0 && p.cents < p.list && <s> {dollars(p.list)}</s>}
                  </span>
                );
              })}
            </p>
            <a className="svc-btn svc-go" href={`/api/choose?kind=${k}`}>
              <b>{KIND_NAME[k]}으로 시작하기</b>
              <span>3분 값 {dollars(table[k][0].cents)}부터</span>
            </a>
            <p className="svc-note">길이는 이야기를 다 하신 뒤 알려 드려요. 길면 그때 늘리거나 두 편으로 나눌 수 있어요.</p>
          </article>
        ))}
      </div>
      {left > 0 && <p className="svc-gold">시작 기념가 · 앞으로 {left}명까지 이 값이에요</p>}
      <p className="svc-refund">
        3분 값을 결제하고 시작해요. <b>그림이나 영상을 만들기 시작하기 전에는 언제든 취소하실 수 있고, 전액 돌려 드려요.</b>
      </p>
    </section>
  );
}
