"use client";

import { useState, type ReactNode } from "react";
import { Submit } from "@/components/v9/Client";
import type { keepVideoState, VideoChoice } from "@/lib/keep/toVideo";
import { keepMakeVideo } from "./videoActions";

/** 간직했어요 화면: make a video from the kept part. Client only for the 남자/여자 choice of 이야기 그림 영상. */
/**
 * `inFold` (the shelf's 영상으로 만들기 fold): no heading (the fold names it) and no video lines (the shelf shows them
 * above the fold with KeepVideoLinks, so they are seen without opening it).
 */
export function KeepVideoButtons({ keptId, state, inFold = false, pilot = false }: { keptId: string; state: Awaited<ReturnType<typeof keepVideoState>>; inFold?: boolean; pilot?: boolean }) {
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
      {ask && <WhoSpoke keptId={keptId} />}
      {/* A4 · 시니어 UI 2단계: a pilot customer pays nothing — no talk of money */}
      <p className="k-mute k-small">{pilot ? "시범 기간이라 영상도 무료로 만들어 드려요." : "마지막에 값을 확인하고 결제해요."}</p>
      {!inFold && <KeepVideoLinks videos={state.videos} />}
    </section>
  );
}

/** 말씀하신 분 남자 / 여자: the answer makes the 이야기 그림 영상. */
function WhoSpoke({ keptId }: { keptId: string }) {
  return (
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
  );
}

/**
 * /video, where the video is already picked: [이 이야기로] makes the talking video at once; the picture video asks who spoke first.
 * `small` (시니어 UI, Tim 2026-12-18 "새 이야기는 크게, 하던·저장한 이야기는 작게"): a white button beside the story's name.
 */
export function KeepVideoPick({ keptId, service, label, small = false }: { keptId: string; service: VideoChoice; label: ReactNode; small?: boolean }) {
  const [ask, setAsk] = useState(false);
  return (
    <div className="k-vid k-vid-pick">
      {service === "talk" ? (
        <form action={keepMakeVideo.bind(null, keptId, "talk")}>
          <Submit className={small ? "k-btn k-white pk-go" : "k-btn k-vbtn talk"}>{label}</Submit>
        </form>
      ) : (
        <button type="button" className={small ? "k-btn k-white pk-go" : "k-btn k-vbtn story"} aria-expanded={ask} onClick={() => setAsk((v) => !v)}>{label}</button>
      )}
      {ask && <WhoSpoke keptId={keptId} />}
    </div>
  );
}

/** One line per video made from the part: 영상이 있어요 / 영상 만드는 중 / 결제 전 · 내 영상에서 보기. */
export function KeepVideoLinks({ videos }: { videos: { id: string; paid: boolean; delivered: boolean }[] }) {
  return videos.map((v) => (
    <a key={v.id} className="k-vid-link" href="/my">{v.delivered ? "영상이 있어요" : v.paid ? "영상 만드는 중" : "결제 전"} · 내 영상에서 보기</a>
  ));
}
