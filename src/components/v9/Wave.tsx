"use client";

import { useEffect, useRef } from "react";

/**
 * UI 새 옷 (2026-12-05): while recording, the voice moves on the screen (Voice Memos style) — bars that
 * scroll in from the right, one every 60 ms, as tall as the voice is loud. Only draws; records nothing.
 * If the browser has no AudioContext (or keeps it suspended), the canvas stays empty and recording still works.
 */
export function Wave({ stream, color = "#b91c1c", className = "k-rec-wave" }: { stream: MediaStream | null; color?: string; className?: string }) {
  const cv = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = cv.current;
    if (!canvas || !stream) return;
    const AC = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    let ac: AudioContext;
    try {
      ac = new AC();
    } catch {
      return;
    }
    const src = ac.createMediaStreamSource(stream);
    const an = ac.createAnalyser();
    an.fftSize = 1024;
    src.connect(an);
    if (ac.state === "suspended") ac.resume().catch(() => null);
    const data = new Uint8Array(an.fftSize);
    const levels: number[] = [];
    const dpr = window.devicePixelRatio || 1;
    let raf = 0;
    let last = 0;
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (t - last < 60) return;
      last = t;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      an.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) {
        const x = (v - 128) / 128;
        sum += x * x;
      }
      const bar = 4;
      const gap = 3;
      levels.push(Math.min(1, Math.sqrt(sum / data.length) * 5));
      while (levels.length > Math.floor(w / (bar + gap))) levels.shift();
      const g = canvas.getContext("2d");
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.fillStyle = color;
      levels.forEach((l, i) => {
        const bh = Math.max(4, l * h);
        const x = w - (levels.length - i) * (bar + gap);
        g.fillRect(x, (h - bh) / 2, bar, bh);
      });
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      src.disconnect();
      ac.close().catch(() => null);
    };
  }, [stream, color]);
  return <canvas ref={cv} className={className} aria-hidden />;
}
