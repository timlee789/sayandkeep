"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * Reads a guide message aloud with the phone's own Korean voice (free, no key).
 * Decision DEC-005 #6: Typecast is the preferred voice once its API terms are
 * checked; this browser voice is the fallback and the first version.
 */
export default function ReadAloud({ text, light = false }: { text: string; light?: boolean }) {
  // false on the server, the real answer in the browser (no hydration mismatch)
  const supported = useSyncExternalStore(
    () => () => {},
    () => "speechSynthesis" in window,
    () => false,
  );
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    return () => {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  if (!supported) return null;

  function toggle() {
    const synth = window.speechSynthesis;
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "ko-KR";
    u.rate = 0.9; // a little slower than normal
    const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith("ko"));
    if (voice) u.voice = voice;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(u);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={speaking ? "읽기 멈추기" : "소리로 듣기"}
      className={`mt-2 inline-flex items-center gap-1 rounded-full px-3 py-1 text-base font-semibold ring-1 ${
        light ? "bg-white/10 text-white ring-white/30" : "bg-white text-teal-800 ring-teal-200"
      }`}
    >
      <span aria-hidden>{speaking ? "■" : "🔊"}</span>
      {speaking ? "멈추기" : "소리로 듣기"}
    </button>
  );
}
