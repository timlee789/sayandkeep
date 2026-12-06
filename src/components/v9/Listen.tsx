"use client";

import { useEffect, useRef, useState } from "react";

/**
 * UI 새 옷 (2026-12-05): "설명 대신 들려 드려요" — a round play pill on the first page.
 * The clip is 10 seconds of Tim's own voice from the ② sample (public/samples/listen.m4a), and the pill says so.
 */
export function Listen({ src, label, sec }: { src: string; label: string; sec: number }) {
  const a = useRef<HTMLAudioElement | null>(null);
  const [on, setOn] = useState(false);
  const [pct, setPct] = useState(0);

  useEffect(() => {
    const el = a.current;
    if (!el) return;
    const tick = () => setPct(el.duration ? el.currentTime / el.duration : 0);
    const end = () => {
      setOn(false);
      setPct(0);
    };
    el.addEventListener("timeupdate", tick);
    el.addEventListener("ended", end);
    return () => {
      el.removeEventListener("timeupdate", tick);
      el.removeEventListener("ended", end);
    };
  }, []);

  function toggle() {
    const el = a.current;
    if (!el) return;
    if (on) {
      el.pause();
      setOn(false);
    } else {
      void el.play();
      setOn(true);
    }
  }

  const r = 21;
  const c = 2 * Math.PI * r;
  return (
    <button type="button" className={on ? "listen on" : "listen"} onClick={toggle} aria-pressed={on}>
      <span className="listen-ring" aria-hidden>
        <svg viewBox="0 0 48 48">
          <circle cx="24" cy="24" r={r} className="bg" />
          <circle cx="24" cy="24" r={r} className="fg" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} />
        </svg>
        <svg viewBox="0 0 24 24" className="listen-ic">
          {on ? <path d="M9 6.5v11M15 6.5v11" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /> : <path d="M9 6.5v11l9-5.5z" fill="currentColor" />}
        </svg>
      </span>
      <span className="listen-t">
        <b>{label}</b>
        <span>{on ? "듣는 중" : `${sec}초 들어 보기`}</span>
      </span>
      <span className="listen-bars" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <i key={i} style={{ animationDelay: `${i * 0.12}s` }} />
        ))}
      </span>
      <audio ref={a} src={src} preload="none" />
    </button>
  );
}
