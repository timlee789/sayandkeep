"use client";

import { useState } from "react";
import { GUIDES, guideFile, guideTime, type Guide } from "@/lib/guides";
import { Icon } from "./Icons";

/**
 * The videos inside [도움]: a list of six, then one playing with the next one under it.
 * The sheet stays the same one, so [닫기] at the bottom is always the way out.
 */
export function Guides({ onBack }: { onBack: () => void }) {
  const [now, setNow] = useState<Guide | null>(null);
  const next = now && GUIDES.find((g) => g.n === now.n + 1);
  if (now)
    return (
      <>
        <h3>{now.n}편. {now.name}</h3>
        <video key={now.n} className="k-guide-v" src={guideFile(now.n, "mp4")} poster={guideFile(now.n, "jpg")} controls autoPlay playsInline aria-label={`사용법 ${now.n}편, ${now.name}`} />
        {next && (
          <button type="button" className="k-btn k-primary" onClick={() => setNow(next)}>
            <Icon name="play" /> 다음 영상 보기
          </button>
        )}
        <button type="button" className="k-btn k-white" onClick={() => setNow(null)}>
          다른 영상 고르기
        </button>
      </>
    );
  return (
    <>
      <h3>어떤 사용법을 볼까요?</h3>
      <ul className="k-guides">
        {GUIDES.map((g) => (
          <li key={g.n}>
            <button type="button" onClick={() => setNow(g)}>
              <span className="k-guide-ic"><Icon name="play" /></span>
              <span className="k-guide-t">
                <b>{g.name}</b>
                <small>{guideTime(g.sec)}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="k-btn k-white" onClick={onBack}>
        ‹ 도움으로
      </button>
    </>
  );
}
