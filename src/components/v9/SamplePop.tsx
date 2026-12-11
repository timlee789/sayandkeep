"use client";

import { useState } from "react";
import { Sheet } from "./Client";
import { Icon } from "./Icons";

/**
 * Tim 2026-12-11: [견본 보기] on each service card opens the sample in a popup — the YouTube video when there is one
 * (youtube-nocookie, starts playing), else our own mp4. The ▶ on the card's picture opens the same popup.
 */
/** as="play": the round ▶ over the card's picture; as="link": the [▶ 견본 보기] link in the card. */
export function SamplePop({ name, youtube, video, poster, as }: { name: string; youtube: string | null; video: string | null; poster?: string; as: "play" | "link" }) {
  const [open, setOpen] = useState(false);
  if (!youtube && !video) return null;
  return (
    <>
      {as === "play" ? (
        <button type="button" className="svm-play" onClick={() => setOpen(true)} aria-label={`${name} 견본 영상 보기`}>
          <Icon name="play" />
        </button>
      ) : (
        <button type="button" className="svm3-sample" onClick={() => setOpen(true)}>
          <Icon name="play" />
          견본 보기
        </button>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} center>
        <h3 style={{ margin: "0 0 10px" }}>{name} 견본</h3>
        <div className="svm-pop-video">
          {youtube ? (
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${youtube}?autoplay=1&rel=0&playsinline=1`}
              title={`${name} 견본`}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
            />
          ) : (
            <video src={video!} poster={poster} controls autoPlay playsInline />
          )}
        </div>
        <button type="button" className="k-btn k-white" style={{ marginTop: 14 }} onClick={() => setOpen(false)}>
          닫기
        </button>
      </Sheet>
    </>
  );
}
