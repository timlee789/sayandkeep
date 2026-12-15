"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "./Icons";
import { KEEP_NAME } from "@/lib/keep/rules";

const KEY = "sk_keep";

/**
 * The fourth service, 말씀만 하세요 (설계서 4.1) — shown to customers as "이야기 저장하기" (Tim 2026-12-14). Hidden until released: KEEP_OPEN=all shows it to everyone;
 * otherwise only a phone that opened ?keep=on once (localStorage sk_keep=on; ?keep=off clears it).
 * Not open for all → nothing on the server and on the first client render, so the server HTML is the same as before.
 */
export function KeepCard({ openForAll, variant, children }: { openForAll: boolean; variant: "home" | "new"; children?: ReactNode }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (openForAll) return;
    const q = new URLSearchParams(window.location.search).get("keep");
    if (q === "on") localStorage.setItem(KEY, "on");
    if (q === "off") localStorage.removeItem(KEY);
    // read after the first paint (the page is drawn on the server without this phone's setting)
    const t = setTimeout(() => setOn(localStorage.getItem(KEY) === "on"), 0);
    return () => clearTimeout(t);
  }, [openForAll]);

  if (!openForAll && !on) return null;

  if (variant === "new") {
    return (
      <div style={{ marginTop: 12 }}>
        <a className="k-opt" href="/api/keep/start" style={{ marginTop: 0 }}>
          <span className="k-opt-ic" aria-hidden>
            🎤
          </span>
          <span className="k-opt-t">
            <b>{KEEP_NAME}</b>
            <span>목소리와 글을 간직해 드려요</span>
          </span>
          <span className="k-opt-end">
            <Icon name="chev" />
          </span>
        </a>
        {children}
      </div>
    );
  }

  return (
    <li className="hv-svc keep">
      <div className="hv-head">
        <span className="hv-ic">
          <span className="hv-emoji" aria-hidden>
            🎤
          </span>
        </span>
        <div>
          <h2>{KEEP_NAME}</h2>
          <p>목소리와 글을 간직해 드려요</p>
        </div>
      </div>
      <div className="hv-body">
        <KeepShot />
        <p className="hv-need-h">가져오실 것</p>
        <ul className="hv-needs">
          <li>
            <Icon name="mic" />내 이야기
          </li>
        </ul>
        <p className="hv-need-h">무료 · 한 달에 이야기 10개까지</p>
        <a className="hv-start" href="/api/keep/start">
          시작하기
        </a>
        {children}
      </div>
    </li>
  );
}

/** A sound wave: how tall each bar is (percent), and how many are already "played". */
const WAVE = [22, 38, 30, 54, 72, 48, 86, 64, 40, 74, 96, 70, 52, 80, 58, 36, 62, 44, 28, 46, 32, 20];
const PLAYED = 9;

/**
 * Tim 2026-12-14: "내 목소리와 글을 이미지로 멋지게 만들어 다른 카드처럼 제목 밑에 크게". Drawn, not a photo: the voice as a
 * sound wave and the words on a page, in the frame of the video cards (handwritten notes, player bar). Not a sample to open.
 */
function KeepShot() {
  return (
    <div className="hv-video hv-keepvid" role="img" aria-label="말씀하신 목소리를 그대로 간직하고, 이야기를 글로 받아 적어 PDF로 드려요.">
      <span className="hv-shot hv-keepshot" aria-hidden>
        <span className="hv-wave">
          {WAVE.map((h, i) => (
            <i key={i} className={i < PLAYED ? "on" : undefined} style={{ height: `${h}%` }} />
          ))}
        </span>
        <span className="hv-page">
          <em>PDF</em>
          <b>부산 피난길</b>
          <span>저는 부산에서 태어났습니다. 피난길은 길었습니다. 그래도 걸었습니다. 어머니는 보퉁이 하나를 가슴에 안고 한 번도 놓지 않으셨어요.</span>
        </span>
        <span className="hv-note" style={{ left: "5%", top: "7%" }}>
          내 목소리
        </span>
        <svg className="hv-arrow" style={{ left: "12%", top: "26%", width: "11%", height: "17%" }} viewBox="0 0 40 30" preserveAspectRatio="none">
          <path d="M4 2 C 3 16, 12 25, 33 26 M26 21 L33 26 L26 30" />
        </svg>
        <span className="hv-note" style={{ left: "55%", top: "6%" }}>
          받아 적은 글
        </span>
      </span>
      <span className="hv-bar" aria-hidden>
        <span className="hv-pb">
          <svg viewBox="0 0 24 24">
            <path d="M6 4l14 8-14 8z" />
          </svg>
        </span>
        <span className="hv-sound">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />
          </svg>
          <span>당신의 목소리</span>
        </span>
        <span className="hv-len hv-pdf">
          <Icon name="book" /> PDF
        </span>
      </span>
    </div>
  );
}
