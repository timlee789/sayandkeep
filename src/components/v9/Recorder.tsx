"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { postWithFile } from "@/lib/sendUpload";
import { postKeepVoice } from "@/lib/keep/sendVoice";
import { keepAwake } from "@/lib/awake";
import { Icon } from "./Icons";
import { Wave } from "./Wave";
import { PlayButton } from "./Senior";

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

/**
 * Big 🎤 → full-screen "녹음 중" → 들어 보기 / 보내기 / 다시 하기 (design v9 §2).
 * part: topic (30 s) | story (10 min) | fix (1 min, the words come back through onText).
 * autoSend (the story, Tim 2026-12-04): [다 말했어요] saves at once, the page stays the same and the
 * button says "이어서 말하기" — no separate "잘 받았어요" step. The last recording can be heard or redone on the page.
 * UI 새 옷 (2026-12-05): while recording, the whole screen is the big time, the voice moving (Wave) and one red stop.
 */
export function Recorder({
  token,
  part,
  maxSec,
  label = "눌러서 말하기",
  small,
  onText,
  autoSend,
  via,
}: {
  token: string;
  part: "topic" | "story" | "fix";
  maxSec: number;
  label?: string;
  small?: boolean;
  onText?: (text: string | null) => void;
  autoSend?: boolean;
  /** "keep" (말씀만 하세요): m4a when the phone can (every phone plays it), sent straight to keep storage. */
  via?: "keep";
}) {
  const router = useRouter();
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const secs = useRef(0);
  const [seconds, setSeconds] = useState(0);
  const [mode, setMode] = useState<"idle" | "rec" | "done" | "sending">("idle");
  const [clip, setClipState] = useState<{ blob: Blob; url: string; seconds: number } | null>(null);
  const clipNow = useRef<{ blob: Blob; url: string; seconds: number } | null>(null);
  const setClip = (c: { blob: Blob; url: string; seconds: number } | null) => {
    clipNow.current = c;
    setClipState(c);
  };
  const [error, setError] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);

  // The screen stays on from the tap until the recording is made and, with autoSend, saved.
  const awake = useRef<(() => void) | null>(null);
  const letSleep = () => {
    awake.current?.();
    awake.current = null;
  };
  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    awake.current?.();
  }, []);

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
    letSleep();
    awake.current = keepAwake();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream, via === "keep" && MediaRecorder.isTypeSupported("audio/mp4") ? { mimeType: "audio/mp4" } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setStream(null);
        const blob = new Blob(chunks.current, { type: r.mimeType || "audio/webm" });
        const c = { blob, url: URL.createObjectURL(blob), seconds: secs.current };
        setClip(c);
        setMode("done");
        if (autoSend) void send(c).finally(letSleep);
        else letSleep();
      };
      rec.current = r;
      r.start();
      setStream(stream);
      secs.current = 0;
      setSeconds(0);
      setMode("rec");
      timer.current = setInterval(() => {
        secs.current += 1;
        setSeconds(secs.current);
        if (secs.current >= maxSec) stop();
      }, 1000);
    } catch {
      letSleep();
      // C3 (Tim 2026-12-13): how to allow the mic — the talking video has no [글로 쓰기] to fall back on
      setError("마이크를 쓸 수 없어요. 휴대폰 설정에서 이 브라우저(Safari 등)의 마이크를 ‘허용’으로 바꾸고 이 화면을 새로 열어 주세요. 그래도 안 되면 [도움]을 눌러 주세요.");
    }
  }

  function stop() {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    rec.current?.stop();
    rec.current = null;
  }

  async function send(given?: { blob: Blob; url: string; seconds: number }) {
    const clip = given ?? clipNow.current;
    if (!clip) return;
    setMode("sending");
    const ext = clip.blob.type.includes("mp4") ? "m4a" : "webm";
    const audio = new File([clip.blob], `voice.${ext}`, { type: clip.blob.type.split(";")[0] });
    const res =
      via === "keep"
        ? await postKeepVoice(token, audio, { duration: String(clip.seconds), part })
        : await postWithFile(token, "voice", "audio", audio, { duration: String(clip.seconds), part }).catch(() => null);
    if (!res?.ok) {
      setMode("done");
      const msg = res?.status === 413 ? ((await res.json().catch(() => null)) as { error?: string } | null)?.error : null;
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

  // small: an ordinary button, so it can sit with [글로 대본작성] in a grid (Tim 2026-12-06);
  // what comes after the button (saving, the clip, an error) then takes the whole row.
  const wide = small ? { gridColumn: "1 / -1" } : undefined;

  if (mode === "rec") {
    return (
      <div className="k-rec" role="dialog" aria-label="녹음 중">
        <p className="k-rec-say">편하게 말씀하세요</p>
        <div className="k-rec-time" aria-live="off">
          <span className="k-rec-dot" aria-hidden />
          {fmt(seconds)}
        </div>
        <Wave stream={stream} />
        <p className="k-rec-max">{fmt(maxSec)}까지 녹음돼요</p>
        <button type="button" className="k-rec-stop" onClick={stop} aria-label="다 말했어요">
          <Icon name="stop" />
        </button>
        <p className="k-rec-stopl">다 말했어요</p>
      </div>
    );
  }

  if (autoSend && mode === "sending") {
    return (
      <div className="k-card" style={{ textAlign: "center", ...wide }}>
        <b>저장하는 중이에요…</b>
      </div>
    );
  }

  if ((mode === "done" || mode === "sending") && clip) {
    return (
      <div className="k-card k-stack" style={wide}>
        <b>녹음했어요 · {fmt(clip.seconds)}</b>
        <span className="k-mute">[보내기]를 누르셔야 저장돼요.</span>
        <PlayButton src={clip.url} label="녹음한 것 들어 보기" />
        {error && <p className="k-warn">{error}</p>}
        <div className="k-row">
          <button type="button" className="k-btn k-white" onClick={() => { setClip(null); setMode("idle"); }} disabled={mode === "sending"}>
            다시 하기
          </button>
          <button type="button" className="k-btn k-primary" onClick={() => send()} disabled={mode === "sending"}>
            {mode === "sending" ? (onText ? "받아 적는 중…" : "보내는 중…") : "보내기"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {error && <p className="k-warn" style={wide}>{error}</p>}
      {small ? (
        <button type="button" className="k-btn k-primary" onClick={start}>
          <Icon name="mic" /> {label}
        </button>
      ) : (
        <button type="button" className="k-mic" onClick={start}>
          <Icon name="mic" />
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
    // Only while the screen is in front: a phone in a pocket does not reload every few seconds.
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, every);
    const back = () => { if (document.visibilityState === "visible") router.refresh(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", back); };
  }, [router, every]);
  return null;
}
