"use client";

import { useRef, useState, useTransition } from "react";
import { Sheet } from "@/components/v9/Client";
import { Icon } from "@/components/v9/Icons";
import { pickTypecastVoice } from "../v9actions";

type V = { key: string; name: string; says: string; gender: "m" | "f"; src: string };

/**
 * Tim 2026-12-06: 3 대본 녹음 — the [성우 목소리] row opens a popup of Typecast voices
 * (남성 6 · 여성 6). ▶ plays a short sample (one at a time); [고르기] saves 성우 + the voice and goes on to 4 영상 준비.
 */
export function VoicePickRow({ token, name, says, on, picked, voices }: { token: string; name: string; says: string; on: boolean; picked: string | null; voices: V[] }) {
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const audio = useRef<HTMLAudioElement | null>(null);

  const stop = () => {
    audio.current?.pause();
    setPlaying(null);
  };
  const play = (v: V) => {
    if (playing === v.key) return stop();
    audio.current?.pause();
    const a = new Audio(v.src);
    audio.current = a;
    a.onended = () => setPlaying(null);
    a.onerror = () => setPlaying(null);
    setPlaying(v.key);
    a.play().catch(() => setPlaying(null));
  };
  const close = () => {
    stop();
    setOpen(false);
  };
  const choose = (v: V) =>
    start(async () => {
      stop();
      await pickTypecastVoice(token, v.key); // goes on to 4 영상 준비
    });

  const group = (g: "m" | "f", title: string) => {
    const list = voices.filter((v) => v.gender === g);
    if (!list.length) return null;
    return (
      <>
        <p className="k-label" style={{ marginTop: 14 }}>{title}</p>
        <div className="k-vlist">
          {list.map((v) => (
            <div key={v.key} className={`k-vrow${picked === v.key ? " on" : ""}`}>
              <button type="button" className={`k-vplay${playing === v.key ? " on" : ""}`} onClick={() => play(v)} aria-label={`${v.name} 목소리 ${playing === v.key ? "멈추기" : "듣기"}`}>
                <Icon name={playing === v.key ? "pause" : "play"} />
              </button>
              <span className="k-vname">
                <b>{v.name}</b>
                <span>{v.says}</span>
              </span>
              <button type="button" className="k-vpick" disabled={pending} onClick={() => choose(v)}>
                {picked === v.key ? "✓ 고름" : "고르기"}
              </button>
            </div>
          ))}
        </div>
      </>
    );
  };

  return (
    <>
      <button type="button" className={`k-opt${on ? " on" : ""}`} aria-pressed={on} onClick={() => setOpen(true)}>
        <span className="k-opt-ic">
          <Icon name="speaker" />
        </span>
        <span className="k-opt-t">
          <b>{name}</b>
          <span>{says}</span>
        </span>
        <span className="k-opt-end">
          <Icon name={on ? "check" : "chev"} />
        </span>
      </button>
      <Sheet open={open} onClose={close}>
        <h3>성우 목소리를 골라 주세요</h3>
        <p className="k-mute k-small" style={{ margin: 0 }}>▶를 눌러 들어 보세요.</p>
        {group("m", "남성")}
        {group("f", "여성")}
        {pending && <p className="k-mute" style={{ textAlign: "center" }}>잠시만요…</p>}
        <button type="button" className="k-btn k-white" style={{ marginTop: 14 }} onClick={close}>
          닫기
        </button>
      </Sheet>
    </>
  );
}
