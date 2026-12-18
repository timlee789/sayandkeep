"use client";

import { Children, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icons";

/**
 * 시니어 UI 2단계 (Tim 2026-12-18, 검토 U5·U12): the small things every screen shares.
 * - BigAsk: on the first visit, ask once whether to show bigger letters (the switch was hidden at the bottom of [도움]).
 * - BigToggle: the same switch, at the bottom of every screen.
 * - PlayButton: one big [▶ 들어 보기] instead of the browser's small player (▶, a dot and ⋮ with hidden menus).
 */

const KEY = "sk_big";

function setBig(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* private mode: only this page */
  }
  document.documentElement.classList.toggle("sk-big", on);
}

/** "글씨를 더 크게 볼까요?" — once, until either answer is pressed (or the switch in [도움] is used). */
export function BigAsk() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    // read after the first paint: the server draws the page without this phone's setting
    const t = setTimeout(() => {
      try {
        setShow(localStorage.getItem(KEY) === null);
      } catch {
        /* private mode: do not ask */
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);
  if (!show) return null;
  const pick = (on: boolean) => {
    setBig(on);
    setShow(false);
  };
  return (
    <section className="k-bigask" aria-label="글씨 크기">
      <p>
        <span className="k-bigask-a" aria-hidden>
          가
        </span>
        글씨를 더 크게 볼까요?
      </p>
      <div className="k-row">
        <button type="button" className="k-btn k-primary" onClick={() => pick(true)}>
          크게 볼게요
        </button>
        <button type="button" className="k-btn k-white" onClick={() => pick(false)}>
          이대로 볼게요
        </button>
      </div>
    </section>
  );
}

/** [가 글씨 크게] / [가 글씨 보통으로]. */
export function BigToggle({ className }: { className?: string }) {
  const [big, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOn(document.documentElement.classList.contains("sk-big")), 0);
    return () => clearTimeout(t);
  }, []);
  return (
    <button
      type="button"
      className={className}
      aria-pressed={big}
      onClick={() => {
        setBig(!big);
        setOn(!big);
      }}
    >
      <span className="k-big-a" aria-hidden>
        가
      </span>
      {big ? "글씨 보통으로" : "글씨 크게"}
    </button>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * [▶ 들어 보기] → [■ 멈추기 · 0:42]. Starting one stops any other sound on the page.
 * `label` names what is heard ("남자 목소리 들어 보기"); `note` sits under it (a length, a number).
 */
export function PlayButton({ src, label = "들어 보기", className = "k-btn k-white k-play", note }: { src: string; label?: string; className?: string; note?: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    // one sound at a time on the page
    const other = (e: Event) => {
      if (e.target !== audio.current) audio.current?.pause();
    };
    document.addEventListener("play", other, true);
    return () => document.removeEventListener("play", other, true);
  }, []);

  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (playing) {
      el.pause();
      return;
    }
    setBroken(false);
    void el.play().catch(() => setPlaying(false));
  };

  return (
    <span className="k-playw">
      <button type="button" className={className} onClick={toggle} aria-pressed={playing}>
        <Icon name={playing ? "stop" : "play"} />
        {playing ? `멈추기 · ${clock(at)}` : label}
      </button>
      {note && !playing && <span className="k-play-note">{note}</span>}
      {broken && <span className="k-mute k-small">지금은 들을 수 없어요. 잠시 뒤에 다시 눌러 주세요.</span>}
      <audio
        ref={audio}
        src={src}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setAt(0);
        }}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
        onError={() => {
          setPlaying(false);
          setBroken(true);
        }}
      />
    </span>
  );
}

/**
 * [가족에게 보내기] for a finished video (시니어 UI 2단계, 검토 완성 화면): the phone's share sheet with the video itself
 * (카카오톡, 문자). The file is fetched on the first tap ("영상을 준비하고 있어요 40%"), and sent on the second, because a
 * phone opens its share sheet only straight from a tap. A phone or computer that cannot share a file gets the
 * three steps to do it by hand, above the screen's own [휴대폰에 저장하기].
 */
export function VideoShare({ src, name }: { src: string; name: string }) {
  const [state, setState] = useState<"idle" | "loading" | "ready" | "help">("idle");
  const [pct, setPct] = useState(0);
  const file = useRef<File | null>(null);

  const prepare = async () => {
    let can = false;
    try {
      can = typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([""], "a.mp4", { type: "video/mp4" })] });
    } catch {
      can = false;
    }
    if (!can) return setState("help");
    setState("loading");
    setPct(0);
    try {
      const r = await fetch(src);
      if (!r.ok || !r.body) throw new Error("no video");
      const total = Number(r.headers.get("content-length")) || 0;
      const reader = r.body.getReader();
      const parts: Uint8Array<ArrayBuffer>[] = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        if (total) setPct(Math.min(99, Math.round((got * 100) / total)));
      }
      file.current = new File(parts, `${name.replace(/[\\/:*?"<>|]/g, "") || "영상"}.mp4`, { type: "video/mp4" });
      setState("ready");
    } catch {
      setState("help");
    }
  };

  const send = () => {
    const f = file.current;
    if (!f) return;
    // called straight from the tap (no await before it)
    navigator.share({ files: [f], title: name }).catch((e: unknown) => {
      if ((e as { name?: string })?.name !== "AbortError") setState("help");
    });
  };

  if (state === "help") {
    return (
      <div className="k-howto" role="status">
        <b>이렇게 보내 주세요</b>
        <ol>
          <li>아래 [휴대폰에 저장하기]를 누르세요.</li>
          <li>휴대폰의 사진(갤러리)에서 영상을 여세요.</li>
          <li>공유 단추를 눌러 카카오톡이나 문자로 보내세요.</li>
        </ol>
      </div>
    );
  }
  if (state === "ready") {
    return (
      <button type="button" className="k-btn k-primary" onClick={send}>
        <Icon name="share" /> 카카오톡·문자로 보내기
      </button>
    );
  }
  return (
    <button type="button" className="k-btn k-primary" onClick={prepare} disabled={state === "loading"} aria-live="polite">
      <Icon name="share" />
      {state === "loading" ? `영상을 준비하고 있어요${pct ? ` ${pct}%` : "…"}` : "가족에게 보내기"}
    </button>
  );
}

/**
 * One question on the screen at a time (시니어 UI 2단계, 검토 편집 물음: eight questions and the length were three screens
 * long, in small grey letters). Every answer stays in the one form; [다음] checks the question on screen first.
 * Each child is one question; the last child holds the button that sends the form.
 */
export function QSteps({ children }: { children: ReactNode }) {
  const items = Children.toArray(children);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const fields = (i: number) => Array.from(box.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(`[data-q="${i}"] input, [data-q="${i}"] textarea`) ?? []);
  const go = (n: number) => {
    setAt(n);
    box.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const next = () => {
    if (fields(at).every((el) => el.reportValidity())) go(at + 1);
  };
  // a question left empty that must be written, found when the form is sent: show it ("invalid" does not bubble, so
  // listen on the way down)
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const show = (e: Event) => {
      const q = (e.target as HTMLElement).closest<HTMLElement>("[data-q]");
      if (q) setAt(Number(q.dataset.q));
    };
    el.addEventListener("invalid", show, true);
    return () => el.removeEventListener("invalid", show, true);
  }, []);
  return (
    <div
      ref={box}
      className="k-qsteps"
      // Enter in a one-line answer goes to the next question instead of sending the form
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT" && at < items.length - 1) {
          e.preventDefault();
          next();
        }
      }}
    >
      <div className="k-qstep-n" aria-live="polite">
        <span>
          {at + 1} / {items.length}
        </span>
        <span className="k-qstep-bar" aria-hidden>
          <i style={{ width: `${((at + 1) * 100) / items.length}%` }} />
        </span>
      </div>
      {items.map((c, i) => (
        <section key={i} data-q={i} hidden={i !== at} className="k-qstep">
          {c}
        </section>
      ))}
      <div className="k-qstep-go">
        {at < items.length - 1 && (
          <button type="button" className="k-btn k-primary" onClick={next}>
            다음
          </button>
        )}
        {at > 0 && (
          <button type="button" className="k-btn k-white" onClick={() => go(at - 1)}>
            ‹ 앞 물음으로
          </button>
        )}
      </div>
    </div>
  );
}
