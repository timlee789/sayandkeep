"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { postWithFile } from "@/lib/sendUpload";
import { keepAwake } from "@/lib/awake";
import { PlayButton } from "./Senior";

/**
 * DEC-050 ③ 8절 — one chapter's voice on the phone.
 *   ChapterRecorder mode "read": the chapter plays without sound above, the customer reads the text: 녹음 → 듣기 → 다시 / 보내기
 *   mode "speak" (길 B): they just talk while watching; the words come back (fitted to the room) into the text box.
 * "속도는 편하게 읽으세요. 영상은 저희가 목소리에 맞춰요."
 */
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
function pickMime() {
  for (const m of ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"]) if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) return m;
  return "";
}

export function ChapterRecorder({ token, chapter, mode, maxSec = 90, onText, videoId }: { token: string; chapter: number; mode: "read" | "speak"; maxSec?: number; onText?: (t: string) => void; videoId?: string }) {
  const router = useRouter();
  const rec = useRef<MediaRecorder | null>(null);
  const parts = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [sec, setSec] = useState(0);
  const [state, setState] = useState<"idle" | "rec" | "have" | "send" | "error">("idle");
  const [url, setUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [err, setErr] = useState("");

  // the screen stays on while they read or speak
  const awake = useRef<(() => void) | null>(null);
  const letSleep = () => {
    awake.current?.();
    awake.current = null;
  };
  useEffect(() => () => awake.current?.(), []);

  const video = () => (videoId ? (document.getElementById(videoId) as HTMLVideoElement | null) : null);

  async function start() {
    setErr("");
    letSleep();
    awake.current = keepAwake();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mime = pickMime();
      const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      parts.current = [];
      r.ondataavailable = (e) => e.data.size && parts.current.push(e.data);
      r.onstop = () => {
        letSleep();
        stream.getTracks().forEach((t) => t.stop());
        const b = new Blob(parts.current, { type: (r.mimeType || "audio/webm").split(";")[0] });
        setBlob(b);
        setUrl(URL.createObjectURL(b));
        setState("have");
      };
      r.start(500);
      rec.current = r;
      setSec(0);
      setState("rec");
      const v = video();
      if (v) {
        v.muted = true;
        v.currentTime = Number(v.dataset.from ?? 0);
        void v.play().catch(() => {});
      }
      timer.current = setInterval(() => {
        setSec((s) => {
          if (s + 1 >= maxSec) stop();
          return s + 1;
        });
      }, 1000);
    } catch {
      letSleep();
      setErr("마이크를 쓸 수 없어요. 휴대폰 설정에서 마이크를 허락해 주세요.");
      setState("error");
    }
  }
  function stop() {
    if (timer.current) clearInterval(timer.current);
    letSleep();
    if (rec.current?.state === "recording") rec.current.stop();
    video()?.pause();
  }
  async function send() {
    if (!blob) return;
    setState("send");
    const ext = blob.type.includes("mp4") ? "m4a" : "webm";
    const file = new File([blob], `chapter${chapter + 1}.${ext}`, { type: blob.type });
    const res = await postWithFile(token, "chapter-read", "audio", file, { chapter: String(chapter), mode, duration: String(sec) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { ok?: boolean; text?: string; error?: string } | null;
    if (!res?.ok || !body) {
      setErr(body?.error ?? "보내지 못했어요. 다시 눌러 주세요.");
      setState("have");
      return;
    }
    if (mode === "speak") {
      onText?.(body.text ?? "");
      setState("idle");
      setUrl(null);
      return;
    }
    setState("idle");
    setUrl(null);
    router.refresh();
  }

  return (
    <div className="k-chrec">
      {state === "rec" ? (
        <button type="button" className="k-btn k-chrec-stop" onClick={stop}>
          ■ 그만 · {fmt(sec)}
        </button>
      ) : state === "have" || state === "send" ? (
        <>
          {url && <PlayButton src={url} label="녹음한 것 들어 보기" />}
          <div className="k-row2">
            <button type="button" className="k-btn k-white" onClick={start} disabled={state === "send"}>
              다시
            </button>
            <button type="button" className="k-btn k-primary" onClick={send} disabled={state === "send"}>
              {state === "send" ? (mode === "speak" ? "받아 적는 중…" : "보내는 중…") : mode === "speak" ? "글로 바꾸기" : "이대로 쓰기"}
            </button>
          </div>
        </>
      ) : (
        <button type="button" className={`k-btn ${mode === "speak" ? "k-white" : "k-primary"}`} onClick={start}>
          {mode === "speak" ? "🎤 영상 보면서 말로 하기" : "🎤 녹음하기"}
        </button>
      )}
      {err && <p className="k-warn">{err}</p>}
    </div>
  );
}

/** 8-1: one chapter's text with the room shown ("자리 12초 · 지금 글 약 10초"), 길 B under it. */
export function ChapterText({ token, chapter, initial, on, roomSec, name, videoId }: { token: string; chapter: number; initial: string; on: boolean; roomSec: number; name: string; videoId?: string }) {
  const [text, setText] = useState(initial);
  const [use, setUse] = useState(on);
  const sec = Math.round(text.replace(/\s/g, "").length / 4.5);
  const over = sec > roomSec * 1.3;
  return (
    <div className="k-chtext">
      <label className="k-check">
        <input type="checkbox" name={`on_${chapter}`} checked={use} onChange={(e) => setUse(e.target.checked)} /> 이 장에 목소리 넣기
      </label>
      {use && (
        <>
          <textarea name={`text_${chapter}`} value={text} onChange={(e) => setText(e.target.value)} rows={3} className="k-input" aria-label={`${name} 목소리 글`} />
          <p className={over ? "k-warn k-small" : "k-mute k-small"}>
            목소리 자리 약 {Math.round(roomSec)}초 · 지금 글 약 {sec}초{over ? " — 조금 길어요. 줄이시면 좋아요." : ""}
          </p>
          <ChapterRecorder token={token} chapter={chapter} mode="speak" onText={(t) => t && setText(t)} videoId={videoId} />
        </>
      )}
      {!use && <input type="hidden" name={`text_${chapter}`} value={text} />}
    </div>
  );
}

/**
 * D14 (Tim 2026-12-13): 목소리 넣을까요? — the three choices; the narrators are listed only while [성우 목소리로] is
 * chosen (they showed under [목소리 없이] too). The form fields stay "voice" and "pick" (voiceChoose).
 */
export function VoiceChoice({
  initial,
  pick,
  selfLine,
  voices,
}: {
  initial: "none" | "self" | "typecast";
  pick: string;
  selfLine: string;
  voices: { key: string; name: string; says: string; src: string }[];
}) {
  const [kind, setKind] = useState(initial);
  const row = (k: typeof kind, title: string, line: string) => (
    <label className="k-checkrow">
      <input type="radio" name="voice" value={k} checked={kind === k} onChange={() => setKind(k)} />
      <span>
        <b>{title}</b> — {line}
      </span>
    </label>
  );
  return (
    <>
      {row("none", "목소리 없이", "배경 음악만")}
      {row("self", "내 목소리로", selfLine)}
      {row("typecast", "성우 목소리로", "아래에서 목소리를 골라 주세요")}
      {kind === "typecast" && (
        <div className="k-vlist k-tclist" style={{ marginTop: 10 }}>
          {voices.map((v) => (
            <label key={v.key} className="k-checkrow">
              <input type="radio" name="pick" value={v.key} defaultChecked={v.key === pick} />
              <span style={{ flex: 1 }}>
                <b>{v.name}</b> <small className="k-mute">{v.says}</small>
                <PlayButton src={v.src} label="들어 보기" className="k-btn k-white k-play k-play-sm" />
              </span>
            </label>
          ))}
        </div>
      )}
    </>
  );
}
