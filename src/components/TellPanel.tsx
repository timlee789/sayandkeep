"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type Props = {
  token: string;
  tell: (formData: FormData) => Promise<void>;
  askCard: () => Promise<void>;
  showHint?: string;
  planItemId?: string; // stage 3: which story group this adds to
};

type Mode = "idle" | "recording" | "typing" | "showing";

function fmt(sec: number) {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

const MAX_RECORD_SEC = 600;

export default function TellPanel({ token, tell, askCard, showHint, planItemId }: Props) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // --- voice ---
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [clip, setClip] = useState<{ blob: Blob; url: string; seconds: number } | null>(null);

  async function startRecording() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunks.current = [];
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks.current, { type: rec.mimeType || "audio/webm" });
        setClip((prev) => {
          if (prev) URL.revokeObjectURL(prev.url);
          return { blob, url: URL.createObjectURL(blob), seconds: secondsRef.current };
        });
      };
      recorder.current = rec;
      rec.start();
      setSeconds(0);
      secondsRef.current = 0;
      setClip(null);
      setMode("recording");
      timer.current = setInterval(() => {
        secondsRef.current += 1;
        setSeconds(secondsRef.current);
        if (secondsRef.current >= MAX_RECORD_SEC) stopRecording();
      }, 1000);
    } catch {
      setError("마이크를 쓸 수 없어요. 아래 ‘글로 쓰기’를 누르시거나 전화로 도움을 받으세요.");
      setMode("idle");
    }
  }
  const secondsRef = useRef(0);

  function stopRecording() {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    recorder.current?.stop();
    recorder.current = null;
  }

  async function sendClip() {
    if (!clip) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    const ext = clip.blob.type.includes("mp4") ? "m4a" : "webm";
    form.append("audio", new File([clip.blob], `voice.${ext}`, { type: clip.blob.type.split(";")[0] }));
    form.append("duration", String(clip.seconds));
    if (planItemId) form.append("planItemId", planItemId);
    const res = await fetch(`/api/p/${token}/voice`, { method: "POST", body: form });
    setBusy(false);
    if (!res.ok) {
      setError("보내지 못했어요. 한 번 더 눌러 주세요. 녹음은 그대로 있습니다.");
      return;
    }
    URL.revokeObjectURL(clip.url);
    setClip(null);
    setMode("idle");
    router.refresh();
  }

  // --- show (photo / video) ---
  const [picked, setPicked] = useState<File | null>(null);
  const [note, setNote] = useState("");

  async function sendShowing() {
    if (!picked) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.append("file", picked);
    form.append("note", note);
    if (planItemId) form.append("planItemId", planItemId);
    const res = await fetch(`/api/p/${token}/show`, { method: "POST", body: form });
    setBusy(false);
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(body?.error ?? "보내지 못했어요. 한 번 더 눌러 주세요.");
      return;
    }
    setPicked(null);
    setNote("");
    setMode("idle");
    router.refresh();
  }

  // --- text ---
  const [text, setText] = useState("");
  function sendText() {
    if (!text.trim()) return;
    const form = new FormData();
    form.append("text", text);
    if (planItemId) form.append("planItemId", planItemId);
    startTransition(async () => {
      await tell(form);
      setText("");
      setMode("idle");
    });
  }

  const working = busy || pending;

  return (
    <section className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-stone-200">
      {error && (
        <p role="alert" className="mb-4 rounded-2xl bg-amber-50 p-4 text-lg text-amber-900">
          {error}
        </p>
      )}

      {mode === "idle" && !clip && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <button onClick={startRecording} className="btn-primary">
              <span className="text-3xl" aria-hidden>🎤</span>
              말하기
            </button>
            <button onClick={() => setMode("showing")} className="btn-secondary">
              <span className="text-3xl" aria-hidden>📷</span>
              보여주기
            </button>
          </div>
          <div className="mt-4 flex flex-wrap justify-center gap-x-6 gap-y-2 text-lg">
            <button onClick={() => setMode("typing")} className="link">
              글로 쓰기
            </button>
            <button
              onClick={() => startTransition(() => askCard())}
              disabled={working}
              className="link"
            >
              무슨 말을 할지 모르겠어요
            </button>
          </div>
        </>
      )}

      {mode === "recording" && (
        <div className="text-center">
          <p className="text-xl font-semibold text-red-700">
            <span className="mr-2 inline-block h-3 w-3 animate-pulse rounded-full bg-red-600" />
            녹음 중 {fmt(seconds)}
          </p>
          <p className="mt-2 text-lg text-stone-600">편하게 말씀하세요. 다 하시면 아래를 눌러 주세요.</p>
          <button
            onClick={() => {
              stopRecording();
              setMode("idle");
            }}
            className="btn-primary mt-4 w-full"
          >
            말 끝내기
          </button>
        </div>
      )}

      {mode === "idle" && clip && (
        <div>
          <p className="text-xl font-semibold">방금 하신 말씀 ({fmt(clip.seconds)})</p>
          <audio controls src={clip.url} className="mt-3 w-full" />
          {busy && (
            <p className="mt-3 text-lg text-stone-600">
              말씀을 글로 옮기고 있어요. 길게 말씀하셨으면 조금 걸릴 수 있어요.
            </p>
          )}
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button onClick={sendClip} disabled={working} className="btn-primary">
              {working ? "듣고 있어요…" : "보내기"}
            </button>
            <button
              onClick={() => {
                URL.revokeObjectURL(clip.url);
                setClip(null);
              }}
              disabled={working}
              className="btn-secondary"
            >
              다시 하기
            </button>
          </div>
        </div>
      )}

      {mode === "typing" && (
        <div>
          <label htmlFor="tell-text" className="text-xl font-semibold">
            글로 들려주세요
          </label>
          <textarea
            id="tell-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            className="mt-3 w-full rounded-2xl border border-stone-300 p-4 text-xl leading-relaxed focus:border-teal-700 focus:outline-none"
            placeholder="생각나는 대로 적으시면 됩니다."
          />
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button onClick={sendText} disabled={working || !text.trim()} className="btn-primary">
              {working ? "듣고 있어요…" : "보내기"}
            </button>
            <button onClick={() => setMode("idle")} disabled={working} className="btn-secondary">
              닫기
            </button>
          </div>
        </div>
      )}

      {mode === "showing" && (
        <div>
          <p className="text-xl font-semibold">사진이나 영상을 보여주세요</p>
          <p className="mt-1 text-lg text-stone-600">
            {showHint || "종이 사진이나 편지는 휴대폰으로 찍어서 올리셔도 좋아요."}
          </p>
          <input
            type="file"
            accept="image/*,video/*,application/pdf"
            onChange={(e) => setPicked(e.target.files?.[0] ?? null)}
            className="mt-4 block w-full text-lg file:mr-4 file:rounded-xl file:border-0 file:bg-teal-700 file:px-5 file:py-3 file:text-lg file:font-semibold file:text-white"
          />
          {picked && (
            <>
              <label htmlFor="show-note" className="mt-4 block text-lg font-semibold">
                이 사진 이야기 (안 쓰셔도 됩니다)
              </label>
              <textarea
                id="show-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                className="mt-2 w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none"
                placeholder="누가, 언제, 어디서 — 아시는 만큼만"
              />
            </>
          )}
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button onClick={sendShowing} disabled={working || !picked} className="btn-primary">
              {working ? "보내는 중…" : "보내기"}
            </button>
            <button onClick={() => setMode("idle")} disabled={working} className="btn-secondary">
              닫기
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
