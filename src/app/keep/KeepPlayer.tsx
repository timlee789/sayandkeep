"use client";

import { useRef, useState } from "react";


/** [▶ 듣기]: the pieces of one story, one after another. */
export function KeepPlayer({ pieces }: { pieces: string[] }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [broken, setBroken] = useState(false);
  const reloaded = useRef<number | null>(null); // the piece that was already reloaded once after an error
  if (!pieces.length) return null;

  const play = (i: number) => {
    const el = audio.current;
    if (!el) return;
    setAt(i);
    setBroken(false);
    reloaded.current = null;
    el.src = pieces[i];
    void el.play().catch(() => setPlaying(false));
  };
  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (playing) el.pause();
    else if (el.src && !el.ended) void el.play().catch(() => setPlaying(false));
    else play(0);
  };

  return (
    <span className="k-keepplay">
      <button type="button" className="k-btn k-primary" style={{ width: "auto", minHeight: 44, padding: "8px 14px" }} onClick={toggle} aria-pressed={playing}>
        {playing ? "❚❚ 멈추기" : "▶ 듣기"}
      </button>
      {broken && <span className="k-mute k-small"> 지금은 들을 수 없어요. 잠시 뒤에 다시 눌러 주세요.</span>}
      {playing && pieces.length > 1 && <span className="k-mute k-small"> {at + 1} / {pieces.length}번째 조각</span>}
      <audio
        ref={audio}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          if (at + 1 < pieces.length) play(at + 1);
          else {
            setPlaying(false);
            setAt(0);
          }
        }}
        onError={() => {
          const el = audio.current;
          if (!el || !el.getAttribute("src")) return;
          // The storage link of a piece lasts a while and may have run out (a long piece, or a long pause).
          // Open the piece again from its address (that signs a fresh link) and go on from the same second. Once per piece.
          if (reloaded.current !== at) {
            const t = el.currentTime;
            reloaded.current = at;
            el.addEventListener(
              "loadedmetadata",
              () => {
                if (t > 0) el.currentTime = t;
                void el.play().catch(() => setPlaying(false));
              },
              { once: true },
            );
            el.src = pieces[at];
            el.load();
            return;
          }
          // the second error on the same piece: go on with the next one, or say it cannot be played
          if (at + 1 < pieces.length) play(at + 1);
          else {
            setPlaying(false);
            setBroken(true);
          }
        }}
      />
    </span>
  );
}
