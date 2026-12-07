"use client";

import { useState, type ReactNode } from "react";
import { Submit } from "@/components/v9/Client";
import { talkOwnVoice } from "../v9actions";

/**
 * Tim 2026-12-06: 내가 들어가는 영상 popup, when 성우 was picked at 3 대본 녹음 — go on with that 성우, or record
 * in my own voice. 성우 → the payment (the box and the button, `pay`); 내 목소리 → [내 목소리로 녹음하기].
 */
export function TalkVoice({ token, narrator, pay }: { token: string; narrator: string; pay: ReactNode }) {
  const [who, setWho] = useState<"narrator" | "self">("narrator");
  const opt = (k: "narrator" | "self", label: string) => (
    <label className={`k-checkrow k-radio${who === k ? " on" : ""}`}>
      <input type="radio" name="talk-voice" checked={who === k} onChange={() => setWho(k)} />
      <span>{label}</span>
    </label>
  );
  return (
    <>
      <p className="k-label" style={{ marginTop: 16 }}>목소리</p>
      <div className="k-stack" style={{ gap: 8 }}>
        {opt("narrator", `성우 목소리 (${narrator})`)}
        {opt("self", "내 목소리")}
      </div>
      <div style={{ marginTop: 14 }}>
        {who === "narrator" ? (
          pay
        ) : (
          <form action={talkOwnVoice.bind(null, token)}>
            <Submit>내 목소리로 녹음하기</Submit>
          </form>
        )}
      </div>
    </>
  );
}
