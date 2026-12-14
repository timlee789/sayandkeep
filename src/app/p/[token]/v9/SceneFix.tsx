"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { approveAsset } from "../actions";
import { acceptFixGuess, confirmSceneFix, keepBeforeFix, planSceneFix, redoPicture, warmUpForFix } from "../v9actions";
import { SayOrWrite } from "./Parts";
import { userMessage } from "@/components/v9/Client";

/**
 * Feature A (설계 v2 2절, DEC-031): look at an AI picture, circle what to change, say it,
 * check "이렇게 고칠게요", and see the fixed picture before/after.
 *
 *   A1 그림 확인 → A2 고칠 곳 표시 → A3 말하기 → A4 이렇게 고칠게요 (A4-2 다시 여쭤 볼게요)
 *   → (A5 기다림: the page) → A6 고친 그림 · 전/후
 */

type Mark = { cx: number; cy: number; rx: number; ry: number; tap?: boolean };
type Pt = { x: number; y: number };
type Step = "a1" | "a2" | "a3" | "a4" | "ask" | "whole";

function Ellipse({ m, kind = "mine" }: { m: Mark; kind?: "mine" | "found" | "flash" }) {
  return (
    <ellipse
      cx={m.cx * 100}
      cy={m.cy * 100}
      rx={m.rx * 100}
      ry={m.ry * 100}
      fill="none"
      stroke={kind === "found" ? "#0d9488" : "#facc15"}
      strokeWidth={5}
      strokeDasharray={kind === "found" ? "10 7" : undefined}
      vectorEffect="non-scaling-stroke"
      className={kind === "flash" ? "k-fix-flash" : undefined}
    />
  );
}

/** The picture with the "AI 재현" tag and circles on top. */
function Pic({ src, alt, marks = [], children }: { src: string; alt: string; marks?: { m: Mark; kind?: "mine" | "found" | "flash" }[]; children?: ReactNode }) {
  return (
    <div className="k-fix-pic">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} draggable={false} />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        {marks.map((x, i) => (
          <Ellipse key={i} m={x.m} kind={x.kind} />
        ))}
      </svg>
      {children}
      <span className="k-ai-tag">AI 재현</span>
    </div>
  );
}

/** A2: draw a loop with a finger (or tap). One place at a time; drawing again replaces it. */
function DrawArea({ src, alt, mark, onMark }: { src: string; alt: string; mark: Mark | null; onMark: (m: Mark | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pts, setPts] = useState<Pt[]>([]);
  const drawing = useRef(false);
  const at = (e: React.PointerEvent): Pt => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const finish = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const r = box.current!.getBoundingClientRect();
    const aspect = r.width / r.height;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const small = x1 - x0 < 0.04 && y1 - y0 < 0.04 * aspect;
    if (!pts.length) return;
    if (small) {
      // a tap: a circle about a quarter of the picture wide
      onMark({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: 0.125, ry: Math.min(0.45, 0.125 * aspect), tap: true });
    } else {
      // a loop: the smallest ellipse around it, a little bigger (rough loops cut through things)
      onMark({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: Math.max(0.05, ((x1 - x0) / 2) * 1.12), ry: Math.max(0.05 * aspect, ((y1 - y0) / 2) * 1.12) });
    }
    setPts([]);
  };
  return (
    <div
      ref={box}
      className="k-fix-pic k-fix-draw"
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture?.(e.pointerId);
        drawing.current = true;
        onMark(null);
        setPts([at(e)]);
      }}
      onPointerMove={(e) => drawing.current && setPts((p) => [...p, at(e)])}
      onPointerUp={finish}
      onPointerCancel={finish}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} draggable={false} />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        {pts.length > 1 && (
          <polyline points={pts.map((p) => `${p.x * 100},${p.y * 100}`).join(" ")} fill="none" stroke="#facc15" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        )}
        {mark && <Ellipse m={mark} />}
      </svg>
      <span className="k-ai-tag">AI 재현</span>
    </div>
  );
}

function say(text: string) {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "ko-KR";
    u.rate = 0.9;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch {
    /* no speech on this phone */
  }
}

export function SceneFix({
  token,
  pid,
  assetId,
  sceneNo,
  src,
  caption,
  redosLeft,
  before,
  fixed,
  limit,
  okHref,
  extraNote,
  opening,
}: {
  token: string;
  pid: string;
  assetId: string;
  sceneNo: number;
  src: string;
  caption: string;
  redosLeft: number;
  before?: string; // A6: the picture before the fix
  fixed?: { plan: string | null; mark: Mark | null };
  limit: ReactNode; // shown instead of "고칠 곳이 있어요" when the redos are used up
  okHref?: string; // v4 (all pictures on one page): [좋아요] goes back to the list instead of approving one picture
  extraNote?: string; // DEC-043 (7-step stories): free fixes left, or the price of one more — instead of "n번 더"
  // Tim 2026-12-11: [고치기 · $0.50] on the picture list already means "something is wrong" — no A1
  // [좋아요]/[고칠 곳이 있어요] step: straight to saying or writing how the picture should change
  opening?: "whole";
}) {
  const router = useRouter();
  const direct = opening === "whole" && redosLeft > 0;
  const home: Step = direct ? "whole" : "a1";
  const [step, setStep] = useState<Step>(home);
  const [mark, setMark] = useState<Mark | null>(null);
  const [plan, setPlan] = useState<{ plan: string; question?: string; found?: Mark | null; redosLeft: number } | null>(null);
  const [show, setShow] = useState<"after" | "before">("after");
  const [flash, setFlash] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [wholeWords, setWholeWords] = useState<string | null>(null); // B9 (Tim 2026-12-13): asked once before a fix is counted
  const [pending, start] = useTransition();
  const alt = `장면 ${sceneNo} 그림`;
  useEffect(() => {
    const t = setTimeout(() => setFlash(false), 2200);
    return () => clearTimeout(t);
  }, []);
  // what A1 [고칠 곳이 있어요] did: wake the PC while the customer talks or writes
  const warmed = useRef(false);
  useEffect(() => {
    if (!direct || warmed.current) return;
    warmed.current = true;
    void warmUpForFix(token).catch(() => {});
  }, [direct, token]);
  const run = (f: () => Promise<void>) =>
    start(async () => {
      setErr(null);
      try {
        await f();
      } catch (e) {
        setErr(userMessage(e, "잘 안 됐어요. 한 번 더 해 주세요."));
      }
    });
  const warn = err && <p className="k-warn">{err}</p>;
  const left = extraNote ?? `이 장면에서 ${redosLeft}번 더 고칠 수 있어요.`;

  if (step === "a2") {
    return (
      <div className="k-stack">
        <p style={{ fontWeight: 700, margin: 0 }}>고칠 곳을 손가락으로 동그라미 그려 주세요.</p>
        <p className="k-mute" style={{ margin: 0 }}>톡 누르기만 하셔도 돼요. 한 번에 한 곳만 고쳐요.</p>
        <DrawArea src={src} alt={alt} mark={mark} onMark={setMark} />
        <button type="button" className="k-btn k-primary" disabled={!mark} onClick={() => setStep("a3")}>다음</button>
        <div className="k-row">
          <button type="button" className="k-btn k-white" onClick={() => setMark(null)} disabled={!mark}>지우기</button>
          <button type="button" className="k-btn k-white" onClick={() => setStep(home)}>돌아가기</button>
        </div>
        {home !== "whole" && <button type="button" className="k-link" onClick={() => setStep("whole")}>그림 전체를 바꿀래요</button>}
      </div>
    );
  }
  if (step === "a3" && mark) {
    return (
      <div className="k-stack">
        <div className="k-fix-small"><Pic src={src} alt={alt} marks={[{ m: mark }]} /></div>
        <p style={{ fontWeight: 700, margin: 0 }}>이 부분을 어떻게 바꿀까요?</p>
        <p className="k-mute" style={{ margin: 0 }}>예: “이 사람은 빼 주세요” · “기와집이었어요” · “더 밝게 해 주세요”</p>
        {pending ? (
          <p className="k-note">말씀을 그림과 맞춰 보고 있어요. 잠깐만요…</p>
        ) : (
          <SayOrWrite
            token={token}
            k={`${pid}:fix:${assetId}`}
            busy={pending}
            onWords={(w) =>
              run(async () => {
                const a = await planSceneFix(token, assetId, mark, w);
                if (a.refused) return setErr(a.refused); // Tim 2026-12-06: illegal or immoral pictures are not made
                setPlan(a);
                setStep(a.question ? "ask" : "a4");
              })
            }
          />
        )}
        {warn}
        <button type="button" className="k-link" onClick={() => setStep("a2")}>다시 표시할게요</button>
      </div>
    );
  }
  if (step === "whole") {
    // straight from the list: a fixed picture keeps its 전/후 and [전 그림이 나아요] (A6 is not shown first any more)
    const compare = direct && Boolean(before);
    return (
      <div className="k-stack">
        <p style={{ fontWeight: 700, margin: 0 }}>{direct ? `장면 ${sceneNo} 그림을 어떻게 고칠까요?` : "그림 전체를 어떻게 바꿀까요?"}</p>
        {compare && (
          <div className="k-seg" role="group" aria-label="고치기 전과 후">
            <button type="button" className={show === "before" ? "on" : ""} onClick={() => setShow("before")}>전</button>
            <button type="button" className={show === "after" ? "on" : ""} onClick={() => setShow("after")}>후</button>
          </div>
        )}
        <div className="k-fix-small">
          <Pic src={compare && show === "before" ? before! : src} alt={compare && show === "before" ? `${alt} (고치기 전)` : alt} />
        </div>
        <p className="k-mute" style={{ margin: 0 }}>예: “더 밝게” · “가게 앞이 보이게”. 말씀대로 그림을 새로 만들어요.</p>
        {wholeWords ? (
          <>
            <div className="k-q" style={{ marginTop: 0 }}>“{wholeWords}”</div>
            <p className="k-mute k-small" style={{ margin: 0 }}>이렇게 그림을 새로 그릴까요? {extraNote ?? ""}</p>
            <button
              type="button"
              className="k-btn k-primary"
              disabled={pending}
              onClick={() => run(async () => { const r = await redoPicture(token, assetId, wholeWords); setWholeWords(null); if (r.refused) return setErr(r.refused); router.refresh(); })}
            >
              {pending ? "잠시만요…" : "네, 새로 그려 주세요"}
            </button>
            <button type="button" className="k-btn k-white" disabled={pending} onClick={() => setWholeWords(null)}>다시 말하기</button>
          </>
        ) : (
          <SayOrWrite token={token} k={`${pid}:whole:${assetId}`} busy={pending} onWords={(w) => setWholeWords(w)} />
        )}
        {direct && <p className="k-mute k-small" style={{ margin: 0 }}>{left}</p>}
        {warn}
        <button type="button" className="k-link" onClick={() => setStep("a2")}>한 곳만 고칠래요</button>
        {compare && (
          <button type="button" className="k-link" disabled={pending} onClick={() => run(async () => { await keepBeforeFix(token, assetId); router.refresh(); })}>
            전 그림이 나아요
          </button>
        )}
      </div>
    );
  }
  if (step === "ask" && plan && mark) {
    return (
      <div className="k-stack">
        <Pic src={src} alt={alt} marks={[{ m: mark }, ...(plan.found ? [{ m: plan.found, kind: "found" as const }] : [])]} />
        <div className="k-q">
          {plan.question}
          <button type="button" className="k-link" style={{ display: "block", marginTop: 6 }} onClick={() => say(plan.question ?? "")}>🔊 들어 보기</button>
        </div>
        {plan.found && (
          <button
            type="button"
            className="k-btn k-primary"
            disabled={pending}
            onClick={() =>
              run(async () => {
                const m = await acceptFixGuess(token, assetId);
                if (m) setMark(m);
                setStep("a4");
              })
            }
          >
            네, 그거예요
          </button>
        )}
        <button type="button" className="k-btn k-white" onClick={() => { setMark(null); setStep("a2"); }}>아니에요, 다시 표시할게요</button>
        {warn}
      </div>
    );
  }
  if (step === "a4" && plan && mark) {
    return (
      <div className="k-stack">
        <div className="k-fix-small"><Pic src={src} alt={alt} marks={[{ m: mark }]} /></div>
        <p style={{ fontWeight: 700, margin: 0 }}>이렇게 고칠게요</p>
        <div className="k-q" style={{ marginTop: 0 }}>
          {plan.plan}
          <button type="button" className="k-link" style={{ display: "block", marginTop: 6 }} onClick={() => say(plan.plan)}>🔊 들어 보기</button>
        </div>
        <button type="button" className="k-btn k-primary" disabled={pending} onClick={() => run(async () => { await confirmSceneFix(token, assetId); router.refresh(); })}>
          {pending ? "잠시만요…" : "네, 고쳐 주세요"}
        </button>
        <button type="button" className="k-btn k-white" disabled={pending} onClick={() => setStep("a3")}>다시 말하기</button>
        <p className="k-mute k-small" style={{ margin: 0 }}>동그라미 밖은 그대로 둬요. {extraNote ?? `이 장면은 ${plan.redosLeft}번 더 고칠 수 있어요.`}</p>
        {warn}
      </div>
    );
  }

  // A1 그림 확인 / A6 고친 그림 · 전/후
  const isFixed = Boolean(before);
  return (
    <div className="k-stack">
      <p style={{ fontWeight: 700, margin: 0 }}>{isFixed ? `장면 ${sceneNo} 그림을 고쳤어요. 괜찮으세요?` : `장면 ${sceneNo} 그림이 나왔어요. 괜찮으세요?`}</p>
      {isFixed && (
        <div className="k-seg" role="group" aria-label="고치기 전과 후">
          <button type="button" className={show === "before" ? "on" : ""} onClick={() => setShow("before")}>전</button>
          <button type="button" className={show === "after" ? "on" : ""} onClick={() => setShow("after")}>후</button>
        </div>
      )}
      <Pic
        src={isFixed && show === "before" ? before! : src}
        alt={isFixed && show === "before" ? `${alt} (고치기 전)` : alt}
        marks={isFixed && flash && fixed?.mark ? [{ m: fixed.mark, kind: "flash" }] : []}
      />
      {isFixed && fixed?.plan && <p className="k-mute" style={{ margin: 0 }}>부탁하신 것: {fixed.plan}</p>}
      {caption && <p className="k-mute" style={{ margin: 0 }}>{caption}</p>}
      <div className="k-row">
        {okHref ? (
          <Link className="k-btn k-primary" href={okHref} style={{ width: "100%" }}>
            좋아요
          </Link>
        ) : (
          <form action={approveAsset.bind(null, token, assetId)}>
            <button className="k-btn k-primary" style={{ width: "100%" }}>좋아요</button>
          </form>
        )}
        {redosLeft > 0 ? (
          <button type="button" className="k-btn k-white" onClick={() => { setMark(null); setStep("a2"); void warmUpForFix(token); }}>
            {isFixed ? "아직이에요" : "고칠 곳이 있어요"}
          </button>
        ) : (
          limit
        )}
      </div>
      {redosLeft > 0 && <p className="k-mute k-small" style={{ margin: 0 }}>{left}</p>}
      {isFixed && (
        <button type="button" className="k-link" disabled={pending} onClick={() => run(async () => { await keepBeforeFix(token, assetId); router.refresh(); })}>
          전 그림이 나아요
        </button>
      )}
      {warn}
    </div>
  );
}
