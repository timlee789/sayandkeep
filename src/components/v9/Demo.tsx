"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { STEPS } from "./steps";
import { BackHistory } from "./Client";
import { Icon } from "./Icons";

const TOPIC = "자식들에게 꼭 하고 싶은 말";
const OWN = [
  "이민 와서 처음 몇 해는 너무 바빠가지고 애들 얼굴을 제대로 못 봤어.",
  "가게 문 닫고 오면 다 자고 있고.",
  "큰애가 열 살 땐가, 지 동생들 밥을 혼자 챙겨 먹였대.",
  "난 그걸 한참 나중에 알았어.",
  "박 사장이 그다음 해 겨울에 왔는데, 새벽마다 셔터를 올려 줬지.",
  "그때 생일 상을 못 차려 준 게 지금도 걸려.",
  "이제라도 고맙고 미안하다고 말하고 싶다.",
];
const POLISHED = [
  "이민 와서 처음 몇 해는 너무 바빠서 아이들 얼굴을 제대로 보지 못했어.",
  "가게 문을 닫고 집에 오면 아이들은 벌써 자고 있었지.",
  "큰애가 열 살 무렵 동생들 밥을 혼자 챙겨 먹였다는 걸, 나는 한참 뒤에야 알았어.",
  "가게 일을 같이 하던 박 사장은 그다음 해 겨울에 왔어.",
  "새벽마다 셔터를 올려 주던 사람이야.",
  "그 바쁜 사이에 생일 상 한 번 제대로 못 차려 준 게 지금도 마음에 걸려.",
  "늦었지만 이제라도 말하고 싶다. 고맙다, 그리고 미안하다.",
];

type Screen = { step: number; body: React.ReactNode; foot?: React.ReactNode };

/** Starting screen for each of the 4 steps (the map's [견본] opens /demo?step=n). */
const STEP_START = [0, 2, 6, 8];

export function Demo() {
  const want = Number(useSearchParams().get("step"));
  const [i, setI] = useState(() => (Number.isInteger(want) && want > 0 && want < 4 ? STEP_START[want] : 0));
  const [fixed, setFixed] = useState(false);
  const [hist, setHist] = useState<number[]>([]);
  const go = (n: number) => { setHist((h) => [...h, i]); setI(n); window.scrollTo(0, 0); };
  const back = () => {
    const prev = hist[hist.length - 1];
    if (prev === undefined) return;
    setHist((h) => h.slice(0, -1));
    if (prev === 4 && i === 5) setFixed(false);
    setI(prev);
    window.scrollTo(0, 0);
  };
  const text = (arr: string[], yellow?: number) => (
    <div className="k-text">
      <p style={{ fontWeight: 800 }}>{TOPIC}</p>
      <p>{arr.map((s, k) => <span key={k} className={k === yellow ? "k-sent yl" : ""}>{s} </span>)}</p>
    </div>
  );
  const polished = fixed ? POLISHED.map((s, k) => (k === 3 ? "가게 일을 같이 하던 박 사장은 그다음 해 봄에 왔어." : s)) : POLISHED;
  const screens: Screen[] = [
    {
      step: 0,
      body: (
        <>
          <h1>오늘 이야기할 주제를 말씀해 주세요</h1>
          <p className="k-mute" style={{ margin: "22px 0 0" }}>이렇게 받아 적었어요</p>
          <div className="k-q" style={{ fontSize: "calc(var(--fs) * 1.15)" }}>‘{TOPIC}’</div>
          <p className="k-mute k-small">견본에서는 🎤를 누르지 않아도 받아 적은 주제가 나와요.</p>
        </>
      ),
      foot: <button className="k-btn k-primary" onClick={() => go(1)}>이 주제로 할게요</button>,
    },
    {
      step: 0,
      body: (
        <>
          <h1>그럼 ‘{TOPIC}’에 대해 말씀해 주세요.</h1>
          <p className="k-mute" style={{ margin: 0 }}>편하게, 생각나는 대로요. 몇 번에 나눠 하셔도 돼요.</p>
          <button className="k-mic" onClick={() => go(2)}><span>🎤</span>눌러서 말하기</button>
          <div className="k-history"><span>지금까지 2번 말씀하셨어요</span></div>
        </>
      ),
      foot: <button className="k-btn k-primary" onClick={() => go(2)}>다 했어요, 글로 만들어 주세요</button>,
    },
    {
      step: 1,
      body: (
        <>
          <b style={{ display: "block", marginTop: 14 }}>잘 안 들린 곳 1 / 1</b>
          <p className="k-label">원래 말씀</p>
          <div className="k-text">“그때 <mark>생일 상장</mark>을… 못 해 준 게 지금도 걸려.”</div>
          <p style={{ fontWeight: 700 }}>‘생일 상장’으로 들렸어요. 맞나요?</p>
          <p className="k-mute k-small">[▶ 들어 보기]를 누르면 그 부분 녹음을 다시 들을 수 있어요.</p>
        </>
      ),
      foot: (
        <div className="k-row">
          <button className="k-btn k-white" onClick={() => go(3)}>🎤 고칠게요</button>
          <button className="k-btn k-primary" onClick={() => go(3)}>맞아요</button>
        </div>
      ),
    },
    {
      step: 1,
      body: (
        <>
          <h1>말씀하신 글</h1>
          <div className="k-note"><b>이 글은</b>말씀하신 그대로예요. ‘음, 그러니까’ 같은 말과 되풀이만 뺐어요.</div>
          {text(OWN)}
          <p className="k-time">소리 내어 읽으면 1분쯤</p>
          <p style={{ fontWeight: 700 }}>이 글을 AI가 다듬어 드릴까요, 아니면 말씀 그대로 쓰실까요?</p>
        </>
      ),
      foot: (
        <>
          <button className="k-btn k-white" onClick={() => go(6)}>🗣 말씀 그대로 쓸게요</button>
          <button className="k-btn k-primary" onClick={() => go(4)}>✨ AI가 다듬어 주세요</button>
        </>
      ),
    },
    {
      step: 1,
      body: (
        <>
          <h1>{fixed ? "고친 글" : "다듬은 글"} · 어떠세요?</h1>
          <div className="k-note">
            <b>{fixed ? "AI의 대답" : "AI가 한 일"}</b>
            {fixed ? "말씀하신 대로 1곳을 고쳤어요. 고친 곳은 노란색이에요." : "말씀 순서를 정리하고 같은 말은 한 번만 넣었어요. 말투는 그대로예요."}
          </div>
          {text(polished, fixed ? 3 : undefined)}
          <p className="k-time">소리 내어 읽으면 1분쯤</p>
          {!fixed && <button className="k-btn k-white" onClick={() => go(5)}>고칠 곳이 있어요</button>}
        </>
      ),
      foot: <button className="k-btn k-primary" onClick={() => go(6)}>좋아요, 이 글로 할게요</button>,
    },
    {
      step: 1,
      body: (
        <>
          <b style={{ display: "block", marginTop: 14 }}>고칠 곳 1 / 1</b>
          <div className="k-said">말씀: “박 사장님은 겨울이 아니라 봄에 왔어요”</div>
          <p className="k-label">지금 문장</p>
          <div className="k-text">가게 일을 같이 하던 박 사장은 그다음 해 겨울에 왔어.</div>
          <p className="k-label">이렇게 고칠게요</p>
          <div className="k-text" style={{ background: "#fffbeb", borderColor: "#fcd34d" }}>가게 일을 같이 하던 박 사장은 그다음 해 <mark>봄</mark>에 왔어.</div>
        </>
      ),
      foot: (
        <>
          <div className="k-row">
            <button className="k-btn k-white" onClick={() => go(4)}>여기가 아니에요</button>
            <button className="k-btn k-white" onClick={() => go(4)}>다르게 고쳐 주세요</button>
          </div>
          <button className="k-btn k-primary" onClick={() => { setFixed(true); go(4); }}>좋아요</button>
        </>
      ),
    },
    {
      step: 2,
      body: (
        <>
          <h1>영상 속 목소리는 누구 목소리로 할까요?</h1>
          <button className="k-pick" onClick={() => go(7)}>성우 목소리로 읽어 드려요 (추천)<small>또박또박 듣기 좋게 읽어요</small></button>
          <button className="k-pick" onClick={() => go(7)}>제 목소리로 직접 읽을게요<small>장면마다 읽어서 녹음해요</small></button>
        </>
      ),
    },
    {
      step: 2,
      body: (
        <>
          <h1>저희가 장면마다 골라 두었어요</h1>
          <p className="k-mute" style={{ margin: 0 }}>바꾸고 싶은 장면만 누르세요.</p>
          {[["이민 온 첫해, 새벽의 작은 가게", "🖼 그림으로 그리기"], ["가게 문을 닫고 돌아온 밤, 잠든 아이들", "🖼 그림으로 그리기"], ["가족사진", "📷 보여 주신 사진"], ["고맙다, 그리고 미안하다", "🔤 글자로 보여 주기"]].map(([v, c], k) => (
            <div key={k} className="k-scene">
              <div><b>장면 {k + 1}</b><div>{v}</div><div className="k-mute">{c}</div></div>
              <span className="k-btn k-white" style={{ minHeight: 48, width: "auto", padding: "8px 12px", fontSize: "calc(var(--fs) * .75)" }}>바꾸기</span>
            </div>
          ))}
        </>
      ),
      foot: <button className="k-btn k-primary" onClick={() => go(8)}>이렇게 정할게요</button>,
    },
    {
      step: 3,
      body: (
        <>
          <h1>할 일 1개 남았어요</h1>
          <p className="k-mute" style={{ margin: 0 }}>장면 4개 중 3개 준비</p>
          <div className="k-card">
            <p style={{ fontWeight: 700 }}>장면 1 그림이 나왔어요. 괜찮으세요?</p>
            <div className="k-img" style={{ height: 180, background: "linear-gradient(160deg,#fde68a,#f59e0b 55%,#78350f)" }} />
            <p className="k-mute">이민 온 첫해, 새벽의 작은 가게</p>
          </div>
        </>
      ),
      foot: (
        <div className="k-row">
          <button className="k-btn k-white" onClick={() => go(9)}>다시 그려 주세요</button>
          <button className="k-btn k-primary" onClick={() => go(9)}>좋아요</button>
        </div>
      ),
    },
    {
      step: 3,
      body: (
        <>
          <h1>영상이 나왔어요</h1>
          <p className="k-mute" style={{ margin: 0 }}>끝까지 보시고 괜찮으시면 [좋아요]를 눌러 주세요.</p>
          <div className="k-video" style={{ height: 200, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 56 }}>▶</div>
        </>
      ),
      foot: (
        <>
          <button className="k-btn k-white" onClick={() => go(10)}>고칠 곳 말하기</button>
          <button className="k-btn k-primary" onClick={() => go(10)}>좋아요</button>
        </>
      ),
    },
    {
      step: 3,
      body: (
        <>
          <h1>YouTube에 올릴 준비를 했어요</h1>
          <p className="k-label">썸네일</p>
          <div style={{ height: 150, borderRadius: 14, background: "linear-gradient(160deg,#fde68a,#f59e0b 55%,#78350f)", display: "flex", alignItems: "flex-end", padding: 12, color: "#fff", fontWeight: 800, border: "5px solid var(--teal)" }}>{TOPIC}</div>
          <p className="k-label">제목</p>
          <div className="k-pick on">{TOPIC}</div>
          <div className="k-pick">이민 온 첫해, 아이들에게</div>
          <p className="k-label">설명</p>
          <div className="k-text">이민 와서 바빴던 몇 해, 아이들에게 하지 못한 말을 이제야 전합니다. SayAndKeep에서 만들었습니다.</div>
        </>
      ),
      foot: <button className="k-btn k-primary" onClick={() => go(11)}>이대로 좋아요</button>,
    },
    {
      step: 3,
      body: (
        <div className="k-wait">
          <div className="k-wait-ic" aria-hidden><Icon name="check" /></div>
          <h1>모두 준비됐어요</h1>
          <p>견본은 여기까지예요. 직접 해 보시려면 [시작하기]를 눌러 주세요.</p>
        </div>
      ),
      foot: (
        <>
          <Link className="k-btn k-primary" href="/start">시작하기</Link>
          <Link className="k-btn k-white" href="/">처음으로</Link>
        </>
      ),
    },
  ];
  const s = screens[i];
  return (
    <div className="k" data-k>
      <header>
        <div className="k-top">
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {hist.length ? (
              <button type="button" className="k-back" onClick={back}>‹ 이전</button>
            ) : want > 0 ? (
              <BackHistory />
            ) : (
              <Link className="k-back" href="/">‹ 이전</Link>
            )}
            <span className="k-who">견본 이야기</span>
          </span>
        </div>
        <div className="k-steps">
          {STEPS.map((t, k) => (
            <div key={t} className={k < s.step ? "done" : k === s.step ? "now" : ""}>{t}</div>
          ))}
        </div>
        <div className="k-demo">
          <span>👆 견본이에요 · 저장되지 않아요</span>
          <Link href="/start">시작하기</Link>
          <Link href="/">그만 보기</Link>
        </div>
      </header>
      <main>{s.body}</main>
      {s.foot && <footer>{s.foot}</footer>}
    </div>
  );
}
