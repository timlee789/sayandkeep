"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { postWithFile } from "@/lib/sendUpload";
import { Icon } from "@/components/v9/Icons";
import { Wave } from "@/components/v9/Wave";

const MAX_SEC = 120;

/**
 * Stage 8: the customer reads one scene's script aloud. Press, read, press again, listen, send.
 * DEC-042 D2: with blockNo, one 30-second block (sceneId = its first scene); sending is the approval
 * ([좋아요, 다음으로]), and the screen is kept on while reading.
 */
export default function SceneRecorder({
  token,
  sceneId,
  redo,
  kit,
  blockNo,
  to,
}: {
  token: string;
  sceneId: string;
  redo?: boolean;
  kit?: "k";
  blockNo?: number;
  // Tim 2026-12-06: the same recorder for one part of the decided script (3 대본 녹음 · [내 목소리]), sent elsewhere
  to?: { endpoint: string; fields: Record<string, string> };
}) {
  // kit "k": the v9 customer screens' buttons (DEC-038 ② 대본 읽기); otherwise the older stage-8 look
  const primary = kit === "k" ? "k-btn k-primary" : "btn-primary w-full";
  const secondary = kit === "k" ? "k-btn k-white" : "btn-secondary w-full";
  const [state, setState] = useState<"idle" | "recording" | "recorded" | "sending" | "error">("idle");
  const [sec, setSec] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const blob = useRef<Blob | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const awake = useRef<{ release: () => Promise<void> } | null>(null);
  const router = useRouter();
  const block = blockNo !== undefined || Boolean(to);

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
        setStream(null);
        blob.current = new Blob(chunks, { type: r.mimeType || "audio/webm" });
        setUrl(URL.createObjectURL(blob.current));
        setState("recorded");
      };
      rec.current = r;
      r.start();
      setStream(stream);
      // keep the screen on while the customer reads (not every browser can)
      const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
      nav.wakeLock?.request("screen").then((l) => (awake.current = l)).catch(() => null);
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
    awake.current?.release().catch(() => null);
    awake.current = null;
    if (rec.current?.state === "recording") rec.current.stop();
  }

  async function send() {
    if (!blob.current) return;
    setState("sending");
    const type = blob.current.type.split(";")[0] || "audio/webm";
    const file = new File([blob.current], `scene.${type.includes("mp4") ? "m4a" : "webm"}`, { type });
    const fields: Record<string, string> = to ? to.fields : block ? { sceneId, kind: "block", blockNo: String(blockNo) } : { sceneId, kind: "narration" };
    const res = await postWithFile(token, to?.endpoint ?? "scene-asset", "file", file, fields).catch(() => null);
    if (!res) return setState("error");
    if (!res.ok) return setState("error");
    setState("idle");
    router.refresh();
  }

  if (state === "recording") {
    // UI 새 옷 (2026-12-05): the time and the voice moving under the text, then one red [다 읽었어요]
    return kit === "k" ? (
      <div className="k-readrec">
        <div className="k-readrec-top">
          <span className="k-rec-dot" aria-hidden />
          <b>
            {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")}
          </b>
        </div>
        <Wave stream={stream} className="k-readrec-wave" />
        <button type="button" onClick={stop} className="k-btn k-red">
          <Icon name="stop" /> 다 읽었어요
        </button>
      </div>
    ) : (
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
          <button type="button" onClick={start} className={secondary}>
            다시 읽기
          </button>
          <button type="button" onClick={send} disabled={state === "sending"} className={primary}>
            {state === "sending" ? "보내는 중…" : block ? "좋아요, 다음으로" : "이걸로 보내기"}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <button type="button" onClick={start} className={redo ? secondary : primary}>
        <Icon name="mic" /> {redo ? (to ? "다시 읽기" : block ? "이 묶음 다시 읽기" : "다시 녹음하기") : block ? "읽기 시작" : "누르고 읽어 주세요"}
      </button>
      {state === "error" && (
        <p className={kit === "k" ? "k-warn" : "mt-1 text-lg text-red-700"}>녹음을 하지 못했어요. 마이크를 허락해 주시고 다시 눌러 주세요.</p>
      )}
    </div>
  );
}
