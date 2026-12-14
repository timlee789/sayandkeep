"use client";

import { useState, type ReactNode } from "react";
import { Sheet } from "./Client";

/**
 * Tim 2026-12-11: the sample opens in a popup — the YouTube video when there is one (youtube-nocookie, starts
 * playing), else our own mp4.
 * Tim 2026-12-13 (Home 시안 v10): the whole video card on the first page is the button; its picture, the handwritten
 * notes and the player bar come in as children.
 */
export function SamplePop({ name, youtube, video, poster, label, className, children }: { name: string; youtube: string | null; video: string | null; poster?: string; label: string; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!youtube && !video) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-label={label}>
        {children}
      </button>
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
