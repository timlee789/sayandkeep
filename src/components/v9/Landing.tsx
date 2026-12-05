import Link from "next/link";
import { helpPhone } from "@/lib/customer";
import { HelpButton } from "./Client";
import { LandingFoot, MakerCard, PromiseStrip } from "./Promise";
import { ServiceChooser } from "./Services";

/**
 * The first page for everyone. Tim 2026-12-04: "첫 화면은 아주 간단하게, 긴 설명과 비용은 [도움]을 눌렀을 때".
 * So the page itself is one sentence and [시작하기]; how it works, the looks, the price and the questions
 * open from [도움]. No login, no AI, no database except the launch-price count.
 * DEC-042 D6: under the service cards, three promises, who makes the videos, and a small footer.
 */

const I = {
  mic: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7" />
    </svg>
  ),
  pen: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z" />
      <path d="M13.5 6.5l4 4" />
    </svg>
  ),
  film: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 10h18M8 5v5M16 5v5M10 13.5l4 2-4 2z" />
    </svg>
  ),
  play: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="2.5" y="5" width="19" height="14" rx="4" />
      <path d="M10 9.5v5l4.5-2.5z" fill="currentColor" />
    </svg>
  ),
  pause: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 9v6M14 9v6" />
    </svg>
  ),
  phone: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 4h3l2 5-2.5 1.5a11 11 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />
    </svg>
  ),
};

const STEPS = [
  {
    k: "STEP 1 · 이야기",
    icon: I.mic,
    title: "말씀만 하시면 돼요",
    body: "오늘 이야기할 주제를 한마디로 말씀하시고, 그 주제에 대해 편하게 이야기하세요. 글로 쓰셔도 돼요.",
    you: "주제를 말하고 편하게 이야기하기",
    we: "말씀을 글로 옮겨요. 잘 안 들린 곳은 여쭤 봐요",
  },
  {
    k: "STEP 2 · 글 다듬기",
    icon: I.pen,
    title: "말씀이 글이 돼요",
    body: "말씀하신 그대로의 글을 먼저 보여 드려요. 직접 고치셔도 되고, AI에게 다듬어 달라고 하셔도 돼요. 말투는 그대로 남아요.",
    you: "읽어 보고 고칠 곳은 직접 고치기",
    we: "원하시면 문장을 다듬어 바로 보여 드려요",
  },
  {
    k: "STEP 3 · 그림",
    icon: I.film,
    title: "그림체를 고르세요",
    body: "모든 장면을 같은 그림체로 그려 드려요. 수채화와 애니메이션 중 마음에 드는 것을 고르시고, 얼굴이 잘 보이는 사진 한 장을 올려 주세요. 누가 읽을지도 고르세요: 성우, 또는 고객님 목소리.",
    you: "그림체·사진 고르고, 누가 읽을지 고르기",
    we: "장면을 나누고, 고르신 그림체로 그려요",
  },
  {
    k: "STEP 4 · 영상",
    icon: I.play,
    title: "YouTube 영상으로 완성돼요",
    body: "장면 그림을 먼저 문자로 보여 드려요. 확인하시면 영상으로 엮어 문자로 알려 드려요. 고객님 YouTube에 올리는 법을 차례로 알려 드리고, 제목·설명·썸네일도 드려요. 올린 링크는 버튼 하나로 가족에게 보내세요.",
    you: "그림을 보고 확인하기 (고칠 곳은 장면마다 2번까지)",
    we: "영상을 엮고, YouTube에 올리는 법을 알려 드려요",
  },
];

const FAQ = [
  ["녹음하는 게 어려우면요?", "큰 🎤 버튼 하나만 누르시면 돼요. 어려우시면 글로 쓰셔도 되고, 언제든 [도움]을 눌러 담당자에게 전화하실 수 있어요."],
  ["한 번에 다 해야 하나요?", "아니요. 몇 번에 나눠 하셔도 돼요. 하신 것은 모두 저장되고, 다음에 오시면 멈춘 곳부터 이어져요."],
  ["영상은 몇 분인가요?", "3분으로 시작해요. 이야기를 다 하시면 대략 몇 분 영상이 되는지 알려 드려요. 3분보다 길면 그때 차액을 내고 6분이나 9분으로 늘리시거나, 두 편으로 나누시거나, 3분에 맞게 줄이실 수 있어요."],
  ["돈은 언제 내나요?", "영상 종류를 고르시고 처음에 3분 값을 내세요. 이야기가 길어 늘리실 때만 차액을 더 내세요. 그림이나 영상을 만들기 시작하기 전에는 언제든 취소하실 수 있고, 전액 돌려 드려요."],
  ["두 영상은 무엇이 다른가요?", "그림 영상은 이야기를 그림으로 그리고 성우가 읽어 드려요. 원하시면 고객님 목소리로도 돼요. 말하는 영상은 고객님 사진이 고객님 목소리로 직접 말하는 모습으로 나오고, 배경에 큰 자막이 나와요. 말하는 영상은 사진 한 장과 목소리가 필요해요. 대본을 30초씩 읽어 녹음하시거나, 말씀 그대로 쓴 글이면 처음 녹음을 그대로 써요."],
  ["다 만든 뒤에 고칠 수 있나요?", "영상을 만들기 전에 장면 그림을 먼저 보여 드려요. 그때 장면마다 2번까지 고치실 수 있어요. 확인하신 뒤 영상을 만들고, 완성 뒤에는 확인하신 그림·이야기와 다르게 나온 곳(예: 이름을 잘못 읽음)만 3일 안에 고쳐 드려요."],
  ["사진이 없어도 되나요?", "그림 영상은 괜찮아요. 장면은 모두 그림으로 그리고, 사진이 없으시면 말씀해 주신 모습으로 그려요. 말하는 영상은 얼굴이 잘 보이는 사진 한 장이 꼭 필요해요."],
  ["제 얼굴과 똑같이 나오나요?", "똑같지는 않아요. 그림책이나 애니메이션 속 인물처럼 그리기 때문에 ‘나를 닮은 그림 인물’로 보시면 돼요. 사진을 한 장 주시면 얼굴이 크게 나오는 장면에서 더 비슷해져요. 사진이 없으면 말씀해 주신 모습으로 그리고, 분위기가 비슷한 정도예요."],
  ["제 말투가 바뀌지 않나요?", "말씀 그대로 쓰실 수도 있고, 다듬더라도 말투는 그대로 두고 문장만 다듬어요. 다듬은 글을 보여 드리고, 마음에 안 드는 곳은 직접 고치실 수 있어요."],
  ["YouTube에는 누가 올리나요?", "고객님 YouTube에 직접 올리세요. 영상이 완성되면 올리는 법을 차례로 보여 드리고, 제목·설명·썸네일도 드려요. 어려우시면 [도움]을 누르세요. 함께 올려 드려요."],
  ["가족에게는 어떻게 보내나요?", "YouTube에 올리신 뒤 그 링크를 받아 가기 화면에 붙여 넣으시면 [가족에게 보내기] 버튼이 나와요. 누르면 카카오톡이나 문자로 링크를 보낼 수 있어요. ‘일부 공개’로 올리시면 링크를 받은 가족만 볼 수 있어요."],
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
          </span>
        </div>
      </header>

      <main>
        <div className="wrap hero simple">
          <span className="eyebrow">말로 남기는 나의 이야기</span>
          <h1>
            말씀하시면,
            <br />
            영상으로 남겨 드려요
          </h1>
          <p className="lead">휴대폰에 대고 이야기만 하세요. 글로 다듬고, 그림을 그려 영상으로 만들어 드려요.</p>
          <ol className="mini4" aria-label="네 단계">
            {STEPS.map((s, i) => (
              <li key={s.k}>
                <span className="ic">{s.icon}</span>
                {["말하기", "글", "그림", "영상"][i]}
              </li>
            ))}
          </ol>
          <a className="btn main" href="#choose">
            영상 고르고 시작하기
          </a>
          <Link className="k-link2" href="/start?back=1">
            이미 시작하셨나요? 이어서 하기
          </Link>
          <p className="hint">
            어떻게 만드는지, 자주 묻는 질문은
            <br />
            위의 <b>[도움]</b>을 눌러 보세요.
          </p>
        </div>
        <div className="wrap">
          <ServiceChooser />
          <PromiseStrip />
          <MakerCard />
          <LandingFoot />
        </div>
      </main>
    </div>
  );
}

/** Everything that used to be on the first page, behind [도움]. Prices are on the page itself now (DEC-039). */
function More() {
  return (
    <div className="k-more">
      <details>
        <summary>어떻게 만드나요? (네 단계)</summary>
        <ol>
          {STEPS.map((s) => (
            <li key={s.k}>
              <b>{s.title}</b>
              <span>{s.body}</span>
              <span className="you">하실 일 · {s.you}</span>
            </li>
          ))}
        </ol>
      </details>
      <details>
        <summary>그림 영상의 그림체 견본</summary>
        <p>같은 이야기를 두 그림체로 그렸어요. 그림 영상의 모든 장면이 고르신 그림으로 나와요.</p>
        {(
          [
            ["watercolor", "수채화 방식", "부드럽고 단순하게"],
            ["anime", "애니메이션 방식", "조금 더 자세하게"],
          ] as const
        ).map(([k, name, says]) => (
          <figure key={k}>
            <div className="grid4">
              {[1, 2, 3, 4].map((n) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={n} src={`/looks/${k}-${n}.jpg`} alt={n === 1 ? `${name} 견본` : ""} loading="lazy" />
              ))}
            </div>
            <figcaption>
              <b>{name}</b> · {says}
            </figcaption>
          </figure>
        ))}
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
