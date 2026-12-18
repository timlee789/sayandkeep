"use client";

import { useEffect, useState } from "react";
import { Icon } from "./Icons";
import { KEEP_NAME } from "@/lib/keep/rules";

const KEY = "sk_keep";

/**
 * The fourth service, 말씀만 하세요 (설계서 4.1) — shown to customers as "이야기 저장하기" (Tim 2026-12-14). Hidden until released: KEEP_OPEN=all shows it to everyone;
 * otherwise only a phone that opened ?keep=on once (localStorage sk_keep=on; ?keep=off clears it).
 * Not open for all → nothing on the server and on the first client render, so the server HTML is the same as before.
 * 시니어 UI 3단계 (Tim 2026-12-18): the one big card on the first page and on /new, with the page's one filled button.
 */
export function KeepCard({ openForAll }: { openForAll: boolean }) {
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

  return (
    <section className="k-keepc" aria-labelledby="k-keepc-h">
      <div className="k-keepc-top">
        <span className="k-keepc-ic" aria-hidden>
          <Icon name="mic" />
        </span>
        <h2 id="k-keepc-h">{KEEP_NAME}</h2>
      </div>
      {/* 검토 U10: one plain sentence */}
      <p className="k-keepc-say">말씀하신 이야기를 목소리와 글로 간직해 드려요.</p>
      {/* Tim 2026-12-18: "무료 · 한 달에 이야기 10개까지" taken out here (the price list below still says it) */}
      <a className="k-btn k-primary k-keepc-go" href="/api/keep/start">
        시작하기
      </a>
    </section>
  );
}
