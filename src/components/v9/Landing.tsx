import { Suspense } from "react";
import Link from "next/link";
import { currentAccountOnce, helpEmail, helpPhone } from "@/lib/customer";
import { HelpButton } from "./Client";
import { LandingFoot } from "./Promise";
import { SameForAll, ServiceMenu } from "./ServiceMenu";
import { MyVideosButton, MyVideosCard } from "./MyVideos";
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
 * coloured service panels with the sample as a video card, the price once in "세 가지 모두 같아요", a big [내 영상].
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
  ["사진", "이야기 그림 영상: 사진은 쓰지 않아요. 내가 말하는 영상: 얼굴 사진이 말하고, 넣어 주신 사진이 영상에 나와요. 편집 영상: 올리신 사진이 영상에 들어가요."],
  ["확인", "장면 그림·편집본을 보내 드리고 48시간 안에 말씀이 없으면 그대로 영상을 만들어요."],
  ["완성 뒤", "저희가 잘못 만든 곳은 3일 안에 말씀하시면 무료로 고쳐 드려요."],
  ["영상 보관", "완성 뒤 1년 동안 [내 영상]에서 언제든 보고 받을 수 있어요."],
  ["YouTube에 올리기", "① [내 영상]에서 영상을 열고 [받기] ② YouTube 앱 → ＋ → 영상 ③ 제목·설명 붙여 넣기 ④ ‘일부 공개’로 올리기"],
  ["녹음 잘하는 법", "조용한 방에서, 휴대폰을 한 뼘 떨어뜨리고, 천천히 말씀해 주세요. 한 번에 10분까지 녹음해요."],
];

const FAQ = [
  ["녹음하는 게 어려우면요?", "큰 마이크 버튼 하나만 누르시면 돼요. 이야기 그림 영상은 글로 쓰셔도 돼요(성우가 읽어 드려요). 내가 말하는 영상은 목소리가 꼭 있어야 해요. 막히시면 [도움]을 눌러 주세요."],
  ["한 번에 다 해야 하나요?", "아니요. 몇 번에 나눠 하셔도 돼요. 하신 것은 모두 저장되고, 다음에 오시면 멈춘 곳부터 이어져요. 30일 동안 그대로 두시면 ‘쉬는 이야기’로 옮겨 두지만, 지우지 않아요."],
  ["영상은 몇 분인가요?", `이야기 영상은 말씀하신 길이대로예요(${MAX_SCRIPT_SEC / 60}분까지). 편집 영상은 고르신 장면에 맞춰 정하고, 편집본에서 길이를 보시고 확정하세요(20분까지).`],
  ["돈은 언제 내나요?", "이야기를 다 넣으시거나 편집 물음에 답하신 뒤 [결제]에서 내세요. 무료 횟수를 넘긴 고치기만 영상이 완성될 때 한 번에 받아요. 시범 고객은 모두 무료예요."],
  ["세 영상은 무엇이 다른가요?", "이야기 그림 영상은 이야기를 애니메이션 그림으로 그리고 내 목소리(또는 성우)로 읽어요. 내가 말하는 영상은 내 얼굴 사진이 내 목소리로 직접 말하고, 넣어 주신 사진이 사이사이 나와요. 영상·사진 편집은 찍어 두신 영상과 사진에서 좋은 장면만 골라 한 편으로 이어요."],
  ["여러 영상을 만들 수 있나요?", "네. 다 만든 영상은 [내 영상]에 모여요. 시작하기 전의 영상은 한 번에 하나씩 만들어요."],
  ["사진이 없어도 되나요?", "이야기 그림 영상과 편집 영상은 괜찮아요. 내가 말하는 영상은 얼굴이 정면으로 잘 보이는, 혼자 찍은 사진 한 장이 꼭 필요해요."],
  ["제 얼굴과 똑같이 나오나요?", "이야기 그림 영상은 애니메이션 그림이라 똑같지는 않아요. 내가 말하는 영상은 보내 주신 얼굴 사진이 그대로 말해요."],
  ["제 말투가 바뀌지 않나요?", "아니요. 말씀하신 그대로 써요. 말로 하시면 그 목소리가 그대로 영상에 들어가요."],
  ["가족에게는 어떻게 보내나요?", "YouTube에 올리신 뒤 그 링크를 받아 가기 화면에 붙여 넣으시면 [가족에게 보내기] 버튼이 나와요. ‘일부 공개’로 올리시면 링크를 받은 가족만 볼 수 있어요."],
];

/** A4 (Tim 2026-12-13): a pilot customer on this phone reads "무료" in the price box. */
async function PilotFacts() {
  const a = await currentAccountOnce();
  return <SameForAll pilot={Boolean(a?.pilotFree)} />;
}

export async function Landing() {
  return (
    <div className="H" data-k>
      <header className="hv-top">
        <Link className="hv-logo" href="/?home=1" aria-label="SayAndKeep 처음 화면">
          Say<i>&amp;</i>Keep
        </Link>
        <span className="hv-top-r">
          <Suspense fallback={null}>
            <MyVideosButton />
          </Suspense>
          <span className="k" style={{ display: "contents" }}>
            <HelpButton phone={helpPhone()} email={helpEmail()} more={<More />} />
          </span>
        </span>
      </header>

      <main>
        {/* Tim 2026-12-13 (Home 시안 v08~v10): one title, the brand in words, and one line under it */}
        <section className="hv-intro">
          <h1>말하고, 간직하세요</h1>
          <p>
            YouTube에 올리고
            <br />
            가족에게 보낼 영상을 만들어요.
          </p>
        </section>
        <Suspense fallback={null}>
          <span className="k" style={{ display: "contents" }}>
            <MyVideosCard />
          </span>
        </Suspense>
        <ServiceMenu />
        <Suspense fallback={<SameForAll />}>
          <PilotFacts />
        </Suspense>
        <LandingFoot />
      </main>
    </div>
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
        견본으로 눌러 보기 (로그인 없이, 무료)
      </Link>
      <Link className="k-link" href="/promise" style={{ display: "block", textAlign: "center", marginTop: 10 }}>
        우리의 약속 보기 ›
      </Link>
    </div>
  );
}
