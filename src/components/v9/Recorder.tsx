"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

/**
 * Big 🎤 → full-screen "녹음 중" → 들어 보기 / 보내기 / 다시 하기 (design v9 §2).
 * part: topic (30 s) | story (10 min) | fix (1 min, the words come back through onText).
 */
export function Recorder({
  token,
  part,
  maxSec,
  label = "눌러서 말하기",
  small,
  onText,
}: {
  token: string;
  part: "topic" | "story" | "fix";
  maxSec: number;
  label?: string;
  small?: boolean;
  onText?: (text: string | null) => void;
}) {
  const router = useRouter();
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const secs = useRef(0);
  const [seconds, setSeconds] = useState(0);
  const [mode, setMode] = useState<"idle" | "rec" | "done" | "sending">("idle");
  const [clip, setClip] = useState<{ blob: Blob; url: string; seconds: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  // A recording not sent yet would be lost if the page is closed: ask first.
  const unsent = mode === "rec" || mode === "done" || mode === "sending";
  useEffect(() => {
    if (!unsent) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsent]);

  async function start() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks.current, { type: r.mimeType || "audio/webm" });
        setClip({ blob, url: URL.createObjectURL(blob), seconds: secs.current });
        setMode("done");
      };
      rec.current = r;
      r.start();
      secs.current = 0;
      setSeconds(0);
      setMode("rec");
      timer.current = setInterval(() => {
        secs.current += 1;
        setSeconds(secs.current);
        if (secs.current >= maxSec) stop();
      }, 1000);
    } catch {
      setError("마이크를 쓸 수 없어요. ‘✍ 글로 쓰기’를 누르시거나 [도움]을 눌러 주세요.");
    }
  }

  function stop() {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    rec.current?.stop();
    rec.current = null;
  }

  async function send() {
    if (!clip) return;
    setMode("sending");
    const form = new FormData();
    const ext = clip.blob.type.includes("mp4") ? "m4a" : "webm";
    form.append("audio", new File([clip.blob], `voice.${ext}`, { type: clip.blob.type.split(";")[0] }));
    form.append("duration", String(clip.seconds));
    form.append("part", part);
    const res = await fetch(`/api/p/${token}/voice`, { method: "POST", body: form });
    if (!res.ok) {
      setMode("done");
      const msg = res.status === 413 ? ((await res.json().catch(() => null)) as { error?: string } | null)?.error : null;
      setError(msg ? `${msg} 더 짧게 녹음하시거나 [다 했어요]를 눌러 주세요.` : "보내지 못했어요. 한 번 더 눌러 주세요. 녹음은 그대로 있어요.");
      return;
    }
    const body = (await res.json().catch(() => null)) as { text?: string | null } | null;
    URL.revokeObjectURL(clip.url);
    setClip(null);
    setMode("idle");
    if (onText) onText(body?.text ?? null);
    else router.refresh();
  }

  if (mode === "rec") {
    return (
      <div className="k-shade center" style={{ background: "#faf7f2" }}>
        <div style={{ textAlign: "center", width: "100%", maxWidth: 420 }}>
          <p>
            편하게 말씀하세요.
            <br />
            다 하시면 아래를 눌러 주세요.
          </p>
          <button type="button" className="k-mic rec" onClick={stop}>
            <span>●</span>
            {fmt(seconds)}
          </button>
          <p className="k-mute">{fmt(maxSec)}까지 녹음돼요</p>
          <button type="button" className="k-btn k-red" onClick={stop}>■ 다 말했어요</button>
        </div>
      </div>
    );
  }

  if ((mode === "done" || mode === "sending") && clip) {
    return (
      <div className="k-card k-stack">
        <b>녹음했어요 ({fmt(clip.seconds)})</b>
        <span className="k-mute k-small">아직 보내지 않았어요. [보내기]를 누르셔야 저장돼요.</span>
        <audio controls src={clip.url} style={{ width: "100%" }} />
        {error && <p className="k-warn">{error}</p>}
        <div className="k-row">
          <button type="button" className="k-btn k-white" onClick={() => { setClip(null); setMode("idle"); }} disabled={mode === "sending"}>
            다시 하기
          </button>
          <button type="button" className="k-btn k-primary" onClick={send} disabled={mode === "sending"}>
            {mode === "sending" ? (onText ? "받아 적는 중…" : "보내는 중…") : "보내기"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {error && <p className="k-warn">{error}</p>}
      {small ? (
        <button type="button" className="k-btn k-primary" onClick={start}>🎤 {label}</button>
      ) : (
        <button type="button" className="k-mic" onClick={start}>
          <span>🎤</span>
          {label}
        </button>
      )}
    </>
  );
}

/** Waiting screens refresh themselves until the work is done. */
export function AutoRefresh({ every = 4000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), every);
    return () => clearInterval(t);
  }, [router, every]);
  return null;
}
