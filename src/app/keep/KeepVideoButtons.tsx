"use client";

import { useState } from "react";
import { Submit } from "@/components/v9/Client";
import type { keepVideoState } from "@/lib/keep/toVideo";
import { keepMakeVideo } from "./videoActions";

/** 간직했어요 화면: make a video from the kept part. Client only for the 남자/여자 choice of 이야기 그림 영상. */
/**
 * `inFold` (the shelf's 영상으로 만들기 fold): no heading (the fold names it) and no video lines (the shelf shows them
 * above the fold with KeepVideoLinks, so they are seen without opening it).
 */
export function KeepVideoButtons({ keptId, state, inFold = false }: { keptId: string; state: Awaited<ReturnType<typeof keepVideoState>>; inFold?: boolean }) {
  const [ask, setAsk] = useState(false);
  if (!state.ok && state.reason !== "long") return null;
  if (!state.ok) {
    return (
      <section className="k-vid" aria-label="영상 만들기">
        <p className="k-mute">10분이 넘는 이야기는 영상으로 만들 수 없어요.</p>
      </section>
    );
  }
  return (
    <section className="k-vid" aria-label="영상 만들기">
      {!inFold && <h2>이 이야기로 영상도 만들 수 있어요</h2>}
      <div className="k-vid-row">
        <button type="button" className="k-btn k-vbtn story" aria-expanded={ask} onClick={() => setAsk((v) => !v)}>이야기 그림 영상</button>
        <form action={keepMakeVideo.bind(null, keptId, "talk")}>
          <Submit className="k-btn k-vbtn talk">내가 말하는 영상</Submit>
        </form>
      </div>
      {ask && (
        <div className="k-vid-ask">
          <p className="k-vid-q">말씀하신 분</p>
          <div className="k-vid-row">
            {([["m", "남자"], ["f", "여자"]] as const).map(([v, label]) => (
              <form key={v} action={keepMakeVideo.bind(null, keptId, "story")}>
                <input type="hidden" name="gender" value={v} />
                <Submit className="k-btn k-vbtn story">{label}</Submit>
              </form>
            ))}
          </div>
        </div>
      )}
      <p className="k-mute k-small">마지막에 값을 확인하고 결제해요.</p>
      {!inFold && <KeepVideoLinks videos={state.videos} />}
    </section>
  );
}

/** One line per video made from the part: 영상이 있어요 / 영상 만드는 중 / 결제 전 · 내 영상에서 보기. */
export function KeepVideoLinks({ videos }: { videos: { id: string; paid: boolean; delivered: boolean }[] }) {
  return videos.map((v) => (
    <a key={v.id} className="k-vid-link" href="/my">{v.delivered ? "영상이 있어요" : v.paid ? "영상 만드는 중" : "결제 전"} · 내 영상에서 보기</a>
  ));
}
