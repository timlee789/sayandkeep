"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { postWithFile } from "@/lib/sendUpload";

const MAX_SEC = 120;

/** Stage 8: the customer reads one scene's script aloud. Press, read, press again, listen, send. */
export default function SceneRecorder({ token, sceneId, redo }: { token: string; sceneId: string; redo?: boolean }) {
  const [state, setState] = useState<"idle" | "recording" | "recorded" | "sending" | "error">("idle");
  const [sec, setSec] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const blob = useRef<Blob | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const router = useRouter();

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        blob.current = new Blob(chunks, { type: r.mimeType || "audio/webm" });
        setUrl(URL.createObjectURL(blob.current));
        setState("recorded");
      };
      rec.current = r;
      r.start();
      setSec(0);
      setState("recording");
      timer.current = setInterval(() => {
        setSec((s) => {
          if (s + 1 >= MAX_SEC) stop();
          return s + 1;
        });
      }, 1000);
    } catch {
      setState("error");
    }
  }

  function stop() {
    if (timer.current) clearInterval(timer.current);
    if (rec.current?.state === "recording") rec.current.stop();
  }

  async function send() {
    if (!blob.current) return;
    setState("sending");
    const type = blob.current.type.split(";")[0] || "audio/webm";
    const file = new File([blob.current], `scene.${type.includes("mp4") ? "m4a" : "webm"}`, { type });
    const res = await postWithFile(token, "scene-asset", "file", file, { sceneId, kind: "narration" }).catch(() => null);
    if (!res) return setState("error");
    if (!res.ok) return setState("error");
    setState("idle");
    router.refresh();
  }

  if (state === "recording") {
    return (
      <button type="button" onClick={stop} className="btn-primary w-full bg-red-700">
        ■ 다 읽었어요 ({sec}초)
      </button>
    );
  }
  if (state === "recorded" || state === "sending") {
    return (
      <div className="space-y-2">
        {url && <audio controls src={url} className="w-full" />}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={start} className="btn-secondary w-full">
            다시 읽기
          </button>
          <button type="button" onClick={send} disabled={state === "sending"} className="btn-primary w-full">
            {state === "sending" ? "보내는 중…" : "이걸로 보내기"}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <button type="button" onClick={start} className={redo ? "btn-secondary w-full" : "btn-primary w-full"}>
        🎤 {redo ? "다시 녹음하기" : "누르고 읽어 주세요"}
      </button>
      {state === "error" && (
        <p className="mt-1 text-lg text-red-700">녹음을 하지 못했어요. 마이크를 허락해 주시고 다시 눌러 주세요.</p>
      )}
    </div>
  );
}
