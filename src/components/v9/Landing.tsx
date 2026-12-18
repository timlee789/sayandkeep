import { Suspense } from "react";
import Link from "next/link";
import { currentAccountOnce, helpEmail } from "@/lib/customer";
import { Shell } from "./Shell";
import { PriceNote, ServiceList } from "./ServiceMenu";
import { dollars } from "@/lib/customer";
import { MAX_SCRIPT_SEC, MIN_SCRIPT_SEC, scriptPrice } from "@/lib/price";
import { FIX_RULE } from "@/lib/extras";

/**
 * The first page for everyone. Tim 2026-12-04: "첫 화면은 아주 간단하게, 긴 설명과 비용은 [도움]을 눌렀을 때".
 * UI 새 옷 (Tim 2026-12-05 "A 옷 + B 뼈대"): the first screen shows instead of telling — a scene from Tim's own
 * sample (public/samples/hero.jpg, cut above the subtitles), 10 seconds of Tim's voice, one title, one button.
 * How it works, the looks and the questions stay behind [도움]. No login, no AI, no database except the launch-price count.
 * DEC-042 D6: under the service cards, three promises, who makes the videos, and a small footer.
 * DEC-045 (Tim 2026-12-06, 견본 v09): [들어가기] in the top bar; under the picture the seven steps, closed, each
 * opening to one line. The kind of video and its price are chosen at 4 영상 준비, so no service cards here.
 * Tim 2026-12-06 (after the deploy): the logo goes home; no sample picture, no voice clip, no promise box;
 * the title is just "말씀, 글을 영상으로". Then: both buttons say [시작하기], and no line under the title.
 * Then: no line above the steps or under the button, no maker card; "우리의 약속 보기" lives in [도움].
 * Tim 2026-12-11: the main page is the service menu (three services), picked here and started at once.
 * Then: no [시작하기] in the top bar (each card has one), nothing under the cards but the footer.
 * Tim 2026-12-13: the page of Home 시안 v10 (Work _design/HomeAlbum_20261213) — title "말하고, 간직하세요", three
 * coloured service panels with the sample as a video card, the price once in the 가격 box, a big [내 영상].
 * 시니어 UI 3단계 (Tim 2026-12-18, 검토 U1·U2·U8·U11): the same house as every other screen — the inner screens' frame
 * (Shell: one line at the top, the same buttons at the bottom) and clothes (A 옷); the title, one line, 이야기 저장하기
 * as the one big card, the videos as rows, the price once, the links. On a computer, wider, the videos side by side.
 */


/** The prices said in [도움]. */
// Tim 2026-12-12: one price for every service ($25 up to 3 minutes, then $2 a minute)
const BASE = dollars(scriptPrice("pictures", MIN_SCRIPT_SEC).cents);
const PER_MIN = dollars(scriptPrice("pictures", MIN_SCRIPT_SEC + 60).cents - scriptPrice("pictures", MIN_SCRIPT_SEC).cents);

/** [도움]: the rules in one line each (견본 v09). */
// A7 (Tim 2026-12-13): the rules and questions as the three services work now (이야기 넣기 · 5 steps; 편집 7 steps)
const RULES: [string, string][] = [
  ["값", `완성 길이로 정해요. 3분까지 ${BASE}, 1분 늘 때마다 ${PER_MIN}씩 더해요. 이야기 영상은 ${MAX_SCRIPT_SEC / 60}분, 편집 영상은 20분까지예요. 시범 고객은 모두 무료예요.`],
  ["고치기", `${FIX_RULE}이고, 영상이 완성될 때 한 번에 받아요.`],
  ["환불", "이야기 영상은 만들기 시작 전에는 언제든 전액 돌려 드려요. 편집 영상은 결제하면 바로 시작해서 취소할 수 없어요."],
  ["사진", "이야기 그림 영상: 사진 없이 만들어요. 원하시면 장면 그림을 내 사진으로 바꿀 수 있어요. 내가 말하는 영상: 얼굴 사진이 말하고, 넣어 주신 사진이 영상에 나와요. 편집 영상: 올리신 사진이 영상에 들어가요."],
  ["확인", "장면 그림·편집본을 보내 드리고 48시간 안에 말씀이 없으면 그대로 영상을 만들어요."],
  ["완성 뒤", "저희가 잘못 만든 곳은 3일 안에 말씀하시면 무료로 고쳐 드려요."],
  ["영상 보관", "완성 뒤 1년 동안 [내 영상]에서 언제든 보고 받을 수 있어요."],
  ["YouTube에 올리기", "[내 영상]에서 그 영상의 [YouTube 자료 받기]를 누르세요. 제목·설명·썸네일을 만들고 올리는 법도 알려 드려요."],
  ["녹음 잘하는 법", "조용한 방에서, 휴대폰을 한 뼘 떨어뜨리고, 천천히 말씀해 주세요. 한 번에 10분까지 녹음해요."],
];

// 시니어 UI 2단계 (Tim 2026-12-18, 검토 [도움]): the five questions people really ask (there were nine, ~1,300 letters)
const FAQ = [
  ["녹음하는 게 어려우면요?", "큰 마이크 버튼 하나만 누르시면 돼요. 막히시면 화면 위의 [도움]을 눌러 주세요."],
  ["한 번에 다 해야 하나요?", "아니요. 몇 번에 나눠 하셔도 돼요. 하신 것은 모두 저장되고, 다음에 오시면 멈춘 곳부터 이어져요."],
  ["돈은 언제 내나요?", "이야기 저장하기는 무료예요(한 달에 10개까지). 영상은 이야기를 다 넣으시거나 편집 물음에 답하신 뒤 [결제]에서 내세요. 시범 고객은 모두 무료예요."],
  ["가족에게 어떻게 보내요?", "이야기는 [내 이야기 보관함]에서, 영상은 완성 화면에서 [가족에게 보내기]를 누르세요. 카카오톡이나 문자로 보낼 수 있어요."],
  ["지운 것은 되살릴 수 있나요?", "아니요. 지우면 되살릴 수 없어요. 그래서 지우기 전에 한 번 더 여쭤봐요."],
];

/** A4 (Tim 2026-12-13): a pilot customer on this phone reads "무료" in the price box. */
async function PilotPrice() {
  const a = await currentAccountOnce();
  return <PriceNote pilot={Boolean(a?.pilotFree)} />;
}

export async function Landing() {
  const email = helpEmail();
  return (
    <Shell who="" home wide helpMore={<More />}>
      <div className="k-front">
        <section className="k-home-intro">
          {/* Tim 2026-12-13 (Home 시안 v08~v10): one title, and one line under it */}
          <h1>말하고, 간직하세요</h1>
          <p className="k-lead">이야기를 들려주시면 목소리와 글로 간직해 드려요. 원하시면 영상으로도 만들어 드려요.</p>
        </section>
        <ServiceList />
        <Suspense fallback={<PriceNote />}>
          <PilotPrice />
        </Suspense>
        {/* the links at the foot of the page, each a full finger high (검토 첫 화면: they were 27px) */}
        <nav className="k-links" aria-label="안내">
          <Link href="/promise">우리의 약속</Link>
          <Link href="/price">가격</Link>
          <Link href="/privacy">개인정보 안내</Link>
          {email && <a href={`mailto:${email}`}>{email}</a>}
        </nav>
      </div>
    </Shell>
  );
}

/** Everything else, behind [도움]: the rules in one line each, the picture sample and the questions. */
function More() {
  return (
    <div className="k-more">
      <details>
        <summary>값 · 고치기 · 환불</summary>
        {RULES.map(([k, v]) => (
          <div key={k} className="qa">
            <b>{k}</b>
            <span>{v}</span>
          </div>
        ))}
      </details>
      <details>
        <summary>그림 영상 견본 (애니메이션)</summary>
        <p>그림 영상의 모든 장면이 이렇게 애니메이션 그림으로 나와요.</p>
        <div className="grid4">
          {[1, 2, 3, 4].map((n) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={n} src={`/looks/anime-${n}.jpg`} alt={n === 1 ? "애니메이션 그림 견본" : ""} loading="lazy" />
          ))}
        </div>
      </details>
      <details>
        <summary>자주 묻는 질문</summary>
        {FAQ.map(([q, a]) => (
          <div key={q} className="qa">
            <b>{q}</b>
            <span>{a}</span>
          </div>
        ))}
      </details>
      <Link className="k-btn k-white" href="/demo">
        견본 보기
      </Link>
      <Link className="k-link" href="/promise" style={{ display: "block", textAlign: "center", marginTop: 10 }}>
        우리의 약속 보기 ›
      </Link>
    </div>
  );
}
