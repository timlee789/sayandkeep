import { dollars } from "@/lib/customer";
import { CLIP_PRICE_LENGTHS, KIND_NAME, LENGTHS, VIDEO_KINDS, MIN_SCRIPT_SEC, clipsPrice, minutes, scriptPrice } from "@/lib/price";

/**
 * DEC-038/039 (Tim 2026-12-04): the two services side by side on the first screen, each with its sample video
 * (empty until Tim has them), what it is, and the prices of the three lengths.
 * DEC-042 D4 (설계 2-1): one button per service — the kind only. It starts at the 3-minute price; the length is
 * asked once the story is told (scenario_length: pay the difference, two videos, or shorter).
 * The button goes to /api/choose, which remembers the choice through the login and opens the payment.
 * Tim 2026-12-16: the sample videos are made-up stories read by voice actors — "아버지의 자전거" (47 s) and
 * "첫 월급과 딸기" (39 s, an AI-made person). The caption says so: no reader should take them for a real customer.
 * Files in public/samples; masters on the Work drive in 10_Projects/5_SayAndKeep/Site_Samples/Demo_v2/07_Final.
 * A new version gets a new file name, or browsers keep showing the old one.
 */
const SAMPLES: Record<(typeof VIDEO_KINDS)[number], { src: string; poster: string; says: string }> = {
  pictures: { src: "/samples/story-v2.mp4", poster: "/samples/story-v2.jpg", says: "견본 · 지어낸 이야기, 성우 목소리 · 47초" },
  talking: { src: "/samples/talk-v2.mp4", poster: "/samples/talk-v2.jpg", says: "견본 · AI로 만든 인물, 성우 목소리 · 39초" },
  // DEC-050 ③: the Florida trip test edit (T49) — the file goes in public/samples only once Tim approves it
  // empty until then: the card shows "견본 준비 중" instead of a player
  clips: { src: "", poster: "", says: "견본 준비 중" },
};
/**
 * UI 새 옷 (Tim 2026-12-05 "A 옷 + B 뼈대"): each card is the sample, a name, one short line and one button.
 * The points list and the per-card notes moved to [도움] / the pay screen; the refund promise is the first line of
 * PromiseStrip right under the cards (설계 1-6), so it is not said twice.
 */
const SHORT: Record<(typeof VIDEO_KINDS)[number], string> = {
  pictures: "이야기를 그림으로 그려요",
  talking: "내 사진이 내 목소리로 말해요",
  clips: "찍어 둔 여행·행사 영상에서 좋은 장면만 골라 배경 음악과 한 편으로",
};
const clipsRow = CLIP_PRICE_LENGTHS.map((sec) => ({ sec, cents: clipsPrice(sec).cents }));
export function ServiceChooser({ id = "choose" }: { id?: string }) {
  // Tim 2026-12-16: the same price as the main page ($25 up to 3 minutes, then $2 a minute) — scriptPrice, what a new story
  // really pays. The old 3/6/9-minute table (priceNow: $15 …) is only for stories made before the 7 steps.
  const cents = (k: (typeof VIDEO_KINDS)[number], sec: number) => scriptPrice(k, sec).cents;
  const perMin = (k: (typeof VIDEO_KINDS)[number]) => dollars(cents(k, MIN_SCRIPT_SEC + 60) - cents(k, MIN_SCRIPT_SEC));
  return (
    <section id={id} className="svc svc2" aria-label="영상 고르기">
      <h2>어떤 영상으로 만들까요?</h2>
      <p className="svc-sub">견본을 눌러 보세요.</p>
      <div className="svc-grid">
        {VIDEO_KINDS.map((k) => (
          <article key={k} className="svc-card">
            {SAMPLES[k].src ? (
              <video className="svc-video svc-sample" controls playsInline preload="none" poster={SAMPLES[k].poster} aria-label={`${KIND_NAME[k]} 견본 영상`}>
                <source src={SAMPLES[k].src} type="video/mp4" />
              </video>
            ) : (
              <div className="svc-video svc-sample" style={{ display: "flex", alignItems: "center", justifyContent: "center", color: "#57534e", aspectRatio: "16 / 9" }}>
                찍어 둔 영상 → 한 편의 영상
              </div>
            )}
            <p className="svc-says">{SAMPLES[k].says}</p>
            <h3>{KIND_NAME[k]}</h3>
            <p className="svc-line">{SHORT[k]}</p>
            <details className="svc-more">
              <summary>값 보기</summary>
              <p className="svc-prices">
                {k === "clips" && clipsRow.map((r, i) => (
                  <span key={r.sec}>
                    {i > 0 && " · "}
                    {minutes(r.sec)}분 {i === 0 ? <b>{dollars(r.cents)}</b> : dollars(r.cents)}
                  </span>
                ))}
                {k !== "clips" && LENGTHS.map((sec, i) => (
                  <span key={sec}>
                    {i > 0 && " · "}
                    {minutes(sec)}분 {i === 0 ? <b>{dollars(cents(k, sec))}</b> : dollars(cents(k, sec))}
                  </span>
                ))}
              </p>
              <p className="svc-note">{k === "clips" ? "3분까지 $25, 1분 늘 때마다 $2 · 최대 20분. 길이는 편집본에서 정해지고, 늘어난 분은 완성 때 받아요." : `3분까지 ${dollars(cents(k, MIN_SCRIPT_SEC))}, 1분 늘 때마다 ${perMin(k)} · 최대 10분. 길이는 이야기를 다 하신 뒤 알려 드려요.`}</p>
            </details>
            <a className="svc-btn svc-go" href={`/api/choose?kind=${k}`}>
              <b>{KIND_NAME[k]}으로 시작</b>
              <span>{dollars(k === "clips" ? clipsRow[0].cents : cents(k, MIN_SCRIPT_SEC))}부터</span>
            </a>
          </article>
        ))}
      </div>
    </section>
  );
}
