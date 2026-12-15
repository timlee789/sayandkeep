import type { ReactNode } from "react";

/**
 * Tim 2026-12-15: the home cards 이야기 저장하기 and 영상·사진 편집 need no big picture (the name says enough).
 * In its place, the same size on both cards: two drawn icons on the card's light colour.
 */
function Art({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="hv-art" role="img" aria-label={label}>
      {children}
    </div>
  );
}

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

/** 이야기 저장하기: a microphone and a tape recorder. */
export function KeepArt() {
  return (
    <Art label="마이크와 녹음기. 말씀하신 목소리를 그대로 간직하고, 이야기를 글로 받아 적어 드려요.">
      <Svg>
        <rect x="18" y="5" width="12" height="23" rx="6" />
        <path d="M11 22a13 13 0 0 0 26 0M24 35v7M17 42h14" />
      </Svg>
      <Svg>
        <path d="M17 13V8h14v5" />
        <rect x="5" y="13" width="38" height="27" rx="4" />
        <circle cx="16" cy="25" r="5" />
        <circle cx="32" cy="25" r="5" />
        <path d="M16 30h16M21 35.5h6" />
      </Svg>
    </Art>
  );
}

/** 영상·사진 편집: a film clapperboard and scissors. */
export function ClipsArt() {
  return (
    <Art label="영상 촬영판과 가위. 찍어 두신 영상과 사진에서 좋은 장면만 골라 한 편으로 만들어요.">
      <Svg>
        <path d="M5 12h38v7H5zM13 12l-4 7M22 12l-4 7M31 12l-4 7M40 12l-4 7" />
        <rect x="5" y="19" width="38" height="22" rx="2.5" />
      </Svg>
      <Svg>
        <circle cx="13" cy="13" r="6" />
        <circle cx="13" cy="35" r="6" />
        <path d="M18 16.5L42 36M18 31.5L42 12" />
      </Svg>
    </Art>
  );
}
