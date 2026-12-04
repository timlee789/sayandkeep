import Link from "next/link";
import { helpPhone, INCLUDED, launchCents, launchLeft, priceCents, bundleCents, dollars, longCents, clipsCents, CLIP_PACK } from "@/lib/customer";
import { Dock, HelpButton } from "./Client";

/**
 * The first page for everyone (Tim 2026-12-01): how the service works, step by step, so a visitor
 * understands it before logging in. No login, no AI, no database except the launch-price count.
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
    body: "오늘 이야기할 주제를 한마디로 말씀하시고, 그 주제에 대해 편하게 이야기하세요. 글로 쓰셔도 되고, 사진을 보여 주셔도 돼요.",
    you: "주제를 말하고 편하게 이야기하기",
    we: "말씀을 글로 옮겨요. 잘 안 들린 곳은 여쭤 봐요",
  },
  {
    k: "STEP 2 · 글 다듬기",
    icon: I.pen,
    title: "말씀이 글이 돼요",
    body: "말씀하신 그대로의 글을 먼저 보여 드려요. 그대로 쓰셔도 되고, AI에게 다듬어 달라고 하셔도 돼요. 말투는 그대로 남아요.",
    you: "읽어 보고 고를 곳만 말로 알려 주기",
    we: "말씀하신 곳만 찾아 고치고, 하나씩 보여 드려요",
  },
  {
    k: "STEP 3 · 그림",
    icon: I.film,
    title: "그림체를 고르세요",
    body: "모든 장면을 같은 그림체로 그려 드려요. 수채화와 애니메이션 중 마음에 드는 것을 고르시고, 얼굴이 잘 보이는 사진 한 장을 올려 주세요.",
    you: "그림체 고르고 사진 한 장 올리기",
    we: "장면을 나누고, 고르신 그림체로 그려요",
  },
  {
    k: "STEP 4 · 영상",
    icon: I.play,
    title: "YouTube 영상으로 완성돼요",
    body: "성우 목소리로 읽어 영상으로 엮어 드려요. 보시고 마음에 드시면, YouTube에 올릴 제목·설명·썸네일까지 준비해 드려요.",
    you: "영상을 보고 [좋아요] 누르기",
    we: "영상을 엮고, YouTube에 올릴 것을 준비해요",
  },
];

const FAQ = [
  ["녹음하는 게 어려우면요?", "큰 🎤 버튼 하나만 누르시면 돼요. 어려우시면 글로 쓰셔도 되고, 언제든 [도움]을 눌러 담당자에게 전화하실 수 있어요."],
  ["한 번에 다 해야 하나요?", "아니요. 몇 번에 나눠 하셔도 돼요. 하신 것은 모두 저장되고, 다음에 오시면 멈춘 곳부터 이어져요."],
  ["영상은 몇 분인가요?", "3분까지 만들어 드려요. 이야기가 길어지면 그때 여쭤 봐요. 3분으로 줄이시거나, 조금 더 내고 6분까지 만드실 수 있어요."],
  ["사진이 없어도 되나요?", "네. 장면은 모두 그림으로 그려 드려요. 주인공 사진이 없으시면 말씀해 주신 모습으로 그려요."],
  ["제 얼굴과 똑같이 나오나요?", "똑같지는 않아요. 그림책이나 애니메이션 속 인물처럼 그리기 때문에 ‘나를 닮은 그림 인물’로 보시면 돼요. 사진을 한 장 주시면 얼굴이 크게 나오는 장면에서 더 비슷해져요. 사진이 없으면 말씀해 주신 모습으로 그리고, 분위기가 비슷한 정도예요."],
  ["제 말투가 바뀌지 않나요?", "말씀 그대로 쓰실 수도 있고, 다듬더라도 말투는 그대로 두고 문장만 다듬어요. 바꾼 곳은 하나씩 보여 드리고 허락받아요."],
  ["YouTube에는 누가 올리나요?", "올리기 전에 제목, 설명, 썸네일을 직접 보시고 정하세요. 정하신 대로 담당자가 파일을 준비해 드려요."],
];

export async function Landing() {
  const left = await launchLeft();
  const now = left > 0 ? Math.min(launchCents(), priceCents()) : priceCents();
  return (
    <div className="L" data-k>
      <header className="bar">
        <div className="wrap">
          <span className="logo">
            Say<i>&amp;</i>Keep
          </span>
          <span className="bar-r">
            <Link href="/start?back=1" style={{ fontSize: ".8em", fontWeight: 800, textDecoration: "underline", textUnderlineOffset: 4 }}>
              이어서 하기
            </Link>
            <span className="k" style={{ display: "contents" }}>
              <HelpButton phone={helpPhone()} />
            </span>
          </span>
        </div>
      </header>

      <main>
        <div className="wrap hero">
          <div>
            <span className="eyebrow">말로 남기는 나의 이야기</span>
            <h1>
              말씀하시면,
              <br />
              영상으로 남겨 드려요
            </h1>
            <p className="lead">살아오신 이야기, 자녀에게 하고 싶은 말. 휴대폰에 대고 말씀만 하시면 글로 다듬고 YouTube 영상으로 만들어 드려요.</p>
            <div className="cta">
              <Link className="btn main" href="/start">
                시작하기
              </Link>
              <Link className="btn line" href="/demo">
                견본으로 눌러 보기
              </Link>
            </div>
          </div>
          <div className="phone" aria-hidden>
            <div className="scr">
              <span style={{ fontWeight: 800 }}>나의 이야기</span>
              <div className="steps4">
                <span className="on" />
                <span />
                <span />
                <span />
              </div>
              <b>오늘 이야기할 주제를 말씀해 주세요</b>
              <span style={{ color: "#57534e" }}>한두 마디로 짧게요.</span>
              <div className="mic">
                {I.mic}
                <span style={{ fontSize: 14 }}>주제 말하기</span>
              </div>
              <div className="pill">✍ 글로 쓰기</div>
            </div>
          </div>
        </div>

        <section className="block how" id="how">
          <div className="wrap">
            <span className="eyebrow">어떻게 만드나요</span>
            <h2>
              네 단계면
              <br />
              영상 한 편이 완성돼요
            </h2>
            <p className="sub">하실 일은 말씀하고 고르는 것뿐이에요. 나머지는 저희가 해요.</p>
            <ol className="steps">
              {STEPS.map((s) => (
                <li key={s.k} className="step">
                  <span className="num">{s.icon}</span>
                  <div>
                    <span className="lbl">{s.k}</span>
                    <h3>{s.title}</h3>
                    <p>{s.body}</p>
                    <div className="who">
                      <div className="you">
                        <span>하실 일</span>
                        {s.you}
                      </div>
                      <div className="we">
                        <span>저희가</span>
                        {s.we}
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="block" id="looks">
          <div className="wrap">
            <span className="eyebrow">그림체 견본</span>
            <h2>
              두 가지 그림 중
              <br />
              하나를 고르세요
            </h2>
            <p className="sub">같은 견본 이야기를 두 그림체로 그렸어요. 영상의 모든 장면이 고르신 그림으로 나와요.</p>
            <div className="looks">
              {(
                [
                  ["watercolor", "수채화 방식", "부드럽고 단순하게"],
                  ["anime", "애니메이션 방식", "조금 더 자세하게"],
                ] as const
              ).map(([k, name, says]) => (
                <figure key={k}>
                  <div className="looks-grid">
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
            </div>
          </div>
        </section>

        <section className="block">
          <div className="wrap">
            <span className="eyebrow">어렵지 않아요</span>
            <h2>
              어르신 혼자서도
              <br />
              끝까지 하실 수 있게
            </h2>
            <div className="easy" style={{ marginTop: 24 }}>
              <div>
                <span className="ic">{I.mic}</span>
                <b>큰 버튼 하나</b>
                <p>한 화면에 할 일은 하나. 큰 버튼을 누르고 말씀하시면 돼요.</p>
              </div>
              <div>
                <span className="ic">{I.pause}</span>
                <b>몇 번에 나눠서</b>
                <p>하신 것은 저장돼요. 다음에 오시면 멈춘 곳부터 이어져요.</p>
              </div>
              <div>
                <span className="ic">{I.phone}</span>
                <b>막히면 [도움]</b>
                <p>어느 화면에서든 [도움]을 누르면 담당자에게 전화나 문자를 할 수 있어요.</p>
              </div>
            </div>
          </div>
        </section>

        <div className="wrap">
          <div className="band">
            <div>
              <h2>먼저 직접 눌러 보세요</h2>
              <p>견본 이야기로 네 단계를 처음부터 끝까지 눌러 볼 수 있어요. 로그인 없이, 돈 들지 않아요.</p>
            </div>
            <Link className="btn" href="/demo">
              견본으로 눌러 보기
            </Link>
          </div>
        </div>

        <section className="block" id="price">
          <div className="wrap">
            <span className="eyebrow">가격</span>
            <h2>이야기 한 편, 한 번만 내세요</h2>
            <div className="price" style={{ marginTop: 24 }}>
              <div className="card">
                <span style={{ fontWeight: 800 }}>YouTube 영상 한 편</span>
                <div className="amt">
                  {now < priceCents() && <s>{dollars(priceCents())}</s>}
                  {dollars(now)}
                </div>
                {left > 0 && <p style={{ margin: "6px 0 0", color: "#a8844c", fontWeight: 800 }}>시작 기념가 · 처음 {left}분 남았어요</p>}
                <ul>
                  {INCLUDED.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
                <p style={{ margin: "10px 0 0", fontSize: ".85em", color: "#57534e" }}>
                  고르실 때만: 6분까지 {dollars(longCents())} 더 · 움직이는 장면 {CLIP_PACK}개 {dollars(clipsCents())}
                </p>
              </div>
              <div className="card">
                <span style={{ fontWeight: 800 }}>이야기 3편 묶음</span>
                <div className="amt">{dollars(bundleCents())}</div>
                <ul>
                  <li>한 편에 약 {dollars(Math.round(bundleCents() / 3 / 100) * 100)}</li>
                  <li>12개월 안에 나눠서 만드세요</li>
                  <li>교회·단체에서 받은 번호가 있으면 더 싸게</li>
                  <li>글로 만들기 전에 그만두시면 모두 돌려 드려요</li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className="block faq" style={{ paddingTop: 10 }}>
          <div className="wrap">
            <span className="eyebrow">자주 묻는 질문</span>
            <h2 style={{ marginBottom: 22 }}>궁금하신 것</h2>
            {FAQ.map(([q, a]) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>

        <div className="wrap end">
          <h2>오늘, 이야기 하나를 남겨 보세요</h2>
          <Link className="btn main" href="/start" style={{ minWidth: 280 }}>
            시작하기
          </Link>
          <br />
          <Link className="k-link2" href="/start?back=1">
            이미 시작하셨나요? 이어서 하기
          </Link>
        </div>
      </main>

      <Dock>
        <Link className="btn main" href="/start">
          시작하기
        </Link>
      </Dock>
    </div>
  );
}
