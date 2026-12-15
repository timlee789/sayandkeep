"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "./Icons";
import { KEEP_NAME } from "@/lib/keep/rules";
import { KeepArt } from "./HvArt";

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
        <KeepArt />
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
