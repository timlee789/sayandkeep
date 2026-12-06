import Link from "next/link";
import { helpPhone } from "@/lib/customer";
import { HelpButton } from "./Client";
import { LandingFoot, MakerCard, PromiseStrip } from "./Promise";
import { Listen } from "./Listen";
import { Icon } from "./Icons";
import { STEPS7 } from "./steps";
import { dollars } from "@/lib/customer";
import { MAX_SCRIPT_SEC, MIN_SCRIPT_SEC, scriptPrice } from "@/lib/price";
import { FREE_PICTURE_FIXES, FREE_VIDEO_FIXES, PICTURE_FIX_CENTS, VIDEO_FIX_CENTS } from "@/lib/extras";

/**
 * The first page for everyone. Tim 2026-12-04: "첫 화면은 아주 간단하게, 긴 설명과 비용은 [도움]을 눌렀을 때".
 * UI 새 옷 (Tim 2026-12-05 "A 옷 + B 뼈대"): the first screen shows instead of telling — a scene from Tim's own
 * sample (public/samples/hero.jpg, cut above the subtitles), 10 seconds of Tim's voice, one title, one button.
 * How it works, the looks and the questions stay behind [도움]. No login, no AI, no database except the launch-price count.
 * DEC-042 D6: under the service cards, three promises, who makes the videos, and a small footer.
 * DEC-045 (Tim 2026-12-06, 견본 v09): [들어가기] in the top bar; under the picture the seven steps, closed, each
 * opening to one line. The kind of video and its price are chosen at 4 영상 준비, so no service cards here.
 */


/** DEC-045 (견본 v09): the seven steps a story goes through, as the signed-out home shows them. */
const P15 = dollars(scriptPrice("pictures", MIN_SCRIPT_SEC).cents);
const P35 = dollars(scriptPrice("talking", MIN_SCRIPT_SEC).cents);
const STEPS7_HOME: [string, string][] = [
  ["말로 들려주세요", "휴대폰에 대고 이야기하세요. 몇 번에 나눠 하셔도 되고, 글로 쓰셔도 돼요."],
  ["글을 보고 고쳐요", "말씀이 글이 돼요. AI가 다듬은 글과 말씀 그대로 중에 고르고, 직접 고치세요. 대본 고치기는 무료예요."],
  ["누가 읽을지 정해요", "성우가 읽거나, 직접 30초씩 나눠 읽으세요."],
  ["영상을 고르고 결제해요", `그림 영상(애니메이션) 또는 말하는 영상(내 사진). 값은 대본 길이로 정해요: 3분까지 ${P15} · ${P35}, 가장 긴 영상은 ${MAX_SCRIPT_SEC / 60}분이에요.`],
  ["그림을 보고 고쳐요", `장면 그림을 먼저 보여 드려요. 장면마다 ${FREE_PICTURE_FIXES}번 무료로 고치고, 내 사진으로 바꿀 수도 있어요.`],
  ["영상을 보고 확인해요", `그림을 영상으로 엮어 보여 드려요. ${FREE_VIDEO_FIXES}번 무료로 고쳐요.`],
  ["만든 영상을 언제든 받아요", "완성 뒤 1년 동안 언제든 받아요. YouTube에 올리는 법도 알려 드려요."],
];

/** [도움]: the rules in one line each (견본 v09). */
const RULES: [string, string][] = [
  ["값", `대본 길이로 정해요. 3분까지 그림 영상 ${P15} · 말하는 영상 ${P35}, 가장 긴 영상은 ${MAX_SCRIPT_SEC / 60}분이에요.`],
  ["고치기", `대본은 무료예요. 그림은 장면마다 ${FREE_PICTURE_FIXES}번, 영상은 ${FREE_VIDEO_FIXES}번 무료예요. 그 뒤로는 그림 ${dollars(PICTURE_FIX_CENTS)} · 영상 ${dollars(VIDEO_FIX_CENTS)}이고, 영상이 완성될 때 한 번에 받아요.`],
  ["환불", "그림을 그리기 시작하기 전에는 언제든 전액 돌려 드려요."],
  ["사진", "그림 주인공을 그리는 데만 쓰고, 영상을 받으신 뒤 지워요."],
  ["그림 확인", "그림을 보내 드리고 48시간 안에 말씀이 없으면 그대로 영상을 만들어요."],
  ["완성 뒤", "저희가 잘못 만든 곳은 3일 안에 말씀하시면 무료로 고쳐 드려요."],
  ["영상 보관", "완성 뒤 1년 동안 영상 리스트에서 언제든 받을 수 있어요."],
  ["YouTube에 올리기", "① 영상 리스트에서 [받기] ② YouTube 앱 → ＋ → 영상 ③ 제목·설명 붙여 넣기 ④ ‘일부 공개’로 올리기"],
  ["녹음 잘하는 법", "조용한 방에서, 휴대폰을 한 뼘 떨어뜨리고, 천천히 읽어 주세요."],
];

const FAQ = [
  ["녹음하는 게 어려우면요?", "큰 마이크 버튼 하나만 누르시면 돼요. 어려우시면 글로 쓰셔도 되고, 언제든 [도움]을 눌러 담당자에게 전화하실 수 있어요."],
  ["한 번에 다 해야 하나요?", "아니요. 몇 번에 나눠 하셔도 돼요. 하신 것은 모두 저장되고, 다음에 오시면 멈춘 곳부터 이어져요. 30일 동안 그대로 두시면 ‘쉬는 이야기’로 옮겨 두지만, 글은 지우지 않아요."],
  ["영상은 몇 분인가요?", `대본 길이대로예요. 3분에서 ${MAX_SCRIPT_SEC / 60}분까지 만들어요. 더 길면 글을 조금 줄여 주세요.`],
  ["돈은 언제 내나요?", "대본이 정해진 뒤 4 영상 준비에서 내세요. 무료 횟수를 넘긴 고치기만 영상이 완성될 때 한 번에 받아요. 그림을 그리기 시작하기 전에는 언제든 전액 돌려 드려요."],
  ["두 영상은 무엇이 다른가요?", "그림 영상은 이야기를 애니메이션 그림으로 그리고 성우가 읽어 드려요. 원하시면 고객님 목소리로도 돼요. 말하는 영상은 고객님 사진이 고객님 목소리로 직접 말하는 모습으로 나오고, 배경에 큰 자막이 나와요. 사진 한 장과 목소리가 필요해요."],
  ["여러 이야기를 만들 수 있나요?", "네. 이야기마다 1~6단계를 따로 하고, 다 만든 영상은 7 영상 리스트에 모여요. 쓰는 중인 이야기는 한 번에 하나예요."],
  ["사진이 없어도 되나요?", "그림 영상은 괜찮아요. 사진이 없으시면 말씀해 주신 모습으로 그려요. 말하는 영상은 얼굴이 잘 보이는 사진 한 장이 꼭 필요해요."],
  ["제 얼굴과 똑같이 나오나요?", "똑같지는 않아요. 애니메이션 속 인물처럼 그리기 때문에 ‘나를 닮은 그림 인물’로 보시면 돼요. 사진을 한 장 주시면 더 비슷해져요."],
  ["제 말투가 바뀌지 않나요?", "말씀 그대로 쓰실 수도 있고, 다듬더라도 말투는 그대로 두고 문장만 다듬어요. 마음에 안 드는 곳은 직접 고치실 수 있어요."],
  ["가족에게는 어떻게 보내나요?", "YouTube에 올리신 뒤 그 링크를 받아 가기 화면에 붙여 넣으시면 [가족에게 보내기] 버튼이 나와요. ‘일부 공개’로 올리시면 링크를 받은 가족만 볼 수 있어요."],
];

export async function Landing() {
  return (
    <div className="L" data-k>
      <header className="bar">
        <div className="wrap">
          <span className="logo">
            Say<i>&amp;</i>Keep
          </span>
          <span className="bar-r">
            <span className="k" style={{ display: "contents" }}>
              <HelpButton phone={helpPhone()} more={<More />} />
            </span>
            <Link className="inb" href="/start">
              들어가기
            </Link>
          </span>
        </div>
      </header>

      <main>
        <div className="wrap hero2">
          <figure className="hero2-pic">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/samples/hero.jpg" alt="견본 영상의 한 장면: 창가에 앉은 팀(Tim)" />
            <figcaption>견본 장면</figcaption>
          </figure>
          <h1>
            말씀하시면,
            <br />
            영상으로 남겨 드려요
          </h1>
          <p className="lead">휴대폰에 대고 이야기만 하세요.</p>
          <Listen src="/samples/listen.m4a" label="팀(Tim)의 목소리" sec={10} />
        </div>
        {/* DEC-045 (견본 v09): before 들어가기 the page shows the whole way — the seven steps, each opens to one line */}
        <div className="wrap k land7">
          <p className="land7-h">
            위 <b>[들어가기]</b>로 시작하거나 이어서 하세요
          </p>
          {STEPS7.map((name, i) => (
            <details key={name} className="land7-step">
              <summary className="k-acc-row next">
                <span className="k-acc-n" aria-hidden>{i + 1}</span>
                <span className="k-acc-t">
                  <b>{name}</b>
                  <small>{STEPS7_HOME[i][0]}</small>
                </span>
                <span className="k-acc-go" aria-hidden>
                  <Icon name="chev" />
                </span>
              </summary>
              <p>{STEPS7_HOME[i][1]}</p>
            </details>
          ))}
          <Link className="k-btn k-primary" href="/start" style={{ marginTop: 20 }}>
            들어가기 · 전화번호로
          </Link>
          <p className="k-mute" style={{ textAlign: "center", marginTop: 8 }}>
            비밀번호는 없어요. 처음이시면 새로 시작하고, 전에 하셨으면 이어서 해요.
          </p>
        </div>
        <div className="wrap">
          <PromiseStrip />
          <MakerCard />
          <LandingFoot />
        </div>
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
        우리의 약속 (환불 · 고치기 · 사진)
      </Link>
    </div>
  );
}
