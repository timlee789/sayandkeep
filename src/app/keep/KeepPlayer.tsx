"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/v9/Icons";
import { PLAYER_START, playerStep, type PlayerEvent } from "@/lib/keep/player";

/** [▶ 듣기]: the pieces of one story, one after another. What happens next is decided in lib/keep/player.ts. */
export function KeepPlayer({ pieces }: { pieces: string[] }) {
  const audio = useRef<HTMLAudioElement>(null);
  const state = useRef(PLAYER_START);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [broken, setBroken] = useState(false);
  if (!pieces.length) return null;

  const step = (e: PlayerEvent) => {
    const el = audio.current;
    if (!el) return;
    const [next, action] = playerStep(state.current, e, pieces.length);
    state.current = next;
    setAt(next.at);
    if (!action) return;
    if ("load" in action) {
      setBroken(false);
      el.src = pieces[action.load]; // the piece's own address: it signs a fresh storage link every time
      if (action.again) el.load();
      void el.play().catch(() => setPlaying(false));
    } else if ("seek" in action) {
      el.currentTime = action.seek;
    } else {
      setPlaying(false);
      if (action.broken) setBroken(true);
    }
  };

  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (playing) el.pause();
    else if (el.src && !el.ended) void el.play().catch(() => setPlaying(false));
    else step({ type: "play", piece: 0 });
  };

  return (
    <span className="k-keepplay">
      <button type="button" className="k-btn k-primary" onClick={toggle} aria-pressed={playing}>
        <Icon name={playing ? "pause" : "play"} /> {playing ? "멈추기" : "듣기"}
      </button>
      {broken && <span className="k-mute k-small">지금은 들을 수 없어요. 잠시 뒤에 다시 눌러 주세요.</span>}
      {playing && pieces.length > 1 && <span className="k-mute k-small">{at + 1} / {pieces.length}번째 녹음</span>}
      <audio
        ref={audio}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => step({ type: "ended" })}
        onLoadedMetadata={() => step({ type: "metadata" })}
        onError={() => {
          const el = audio.current;
          if (!el || !el.getAttribute("src")) return; // no piece put in yet
          step({ type: "error", time: el.currentTime });
        }}
      />
    </span>
  );
}
