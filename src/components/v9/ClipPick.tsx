"use client";

import { useMemo, useRef, useState } from "react";
import { MARK } from "@/lib/clips/hearts";

/**
 * DEC-053 (Tim 2026-12-10) 고르기: while the files upload, one screen per video (or photo); the file plays straight
 * from the phone, no waiting for the internet.
 * Tim: start and end are two big buttons, different in colour and shape, with the seconds shown —
 *   [▶ 여기부터] (green, round): the part starts 1 s before the press
 *   [■ 여기까지] (red, square):  the part ends at the press
 * as many parts in one video as the customer likes. A video with parts: only those are used. [✕ 이 영상 빼기]
 * leaves the file out; [다음 영상 →] with nothing marked leaves it to us. Pressing only (no dragging, no double or
 * long press); buttons 48 px or more. The time is always shown ("00:42 / 01:40").
 */
export type Part = { in: number; out: number; thumb: string };
export type PickItem = {
  key: string; // the upload row
  file: File;
  photo: boolean;
  parts: Part[];
  dropped: boolean;
};

// the phone's file, played in place: one link per file, the older ones let go (not in an effect: in development
// React runs an effect's cleanup once more, which would let go of the link still in use)
const urls = new Map<File, string>();
function urlOf(f: File) {
  let u = urls.get(f);
  if (!u) {
    u = URL.createObjectURL(f);
    urls.set(f, u);
  }
  for (const [k, v] of urls) {
    if (k !== f && urls.size > 3) {
      URL.revokeObjectURL(v);
      urls.delete(k);
    }
  }
  return u;
}

const mmss = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
const whenOf = (f: File) => {
  if (!f.lastModified) return "";
  const d = new Date(f.lastModified);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${d.getHours() < 12 ? "오전" : "오후"}`;
};
const secText = (s: number) => (s < 60 ? `${Math.round(s)}초` : `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초`);

function thumbOf(v: HTMLVideoElement) {
  try {
    if (v.readyState < 2 || !v.videoWidth) return "";
    const c = document.createElement("canvas");
    c.width = 96;
    c.height = Math.round((96 * v.videoHeight) / v.videoWidth);
    c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.6);
  } catch {
    return "";
  }
}

export function ClipPick({
  items,
  at,
  setAt,
  onParts,
  onDrop,
  onClose,
  onFinish,
  finishing,
  keepDays,
  progress,
  stopped = 0,
  refused = 0,
  others = 0,
  agree,
  setAgree,
  finishError = "",
}: {
  items: PickItem[];
  at: number; // items.length = the summary
  setAt: (n: number) => void;
  onParts: (key: string, parts: Part[]) => void;
  onDrop: (key: string, dropped: boolean) => void;
  onClose: () => void; // back to the file list (only when an upload stopped)
  /** Tim 2026-12-10: one button to finish — the consent is here, and the questions page comes right after the uploads. */
  onFinish: () => void;
  finishing: string; // "" or what the customer waits for (the uploads still going, or a problem)
  keepDays: number;
  progress: string;
  /** files that could not be sent (Tim 2026-12-12): said at the top, with the way to the list */
  stopped?: number;
  /** D2 (Tim 2026-12-13): files that cannot be taken — left out, said once */
  refused?: number;
  /** D11 (Tim 2026-12-13): files up on the server that are not on this screen (Google 포토, an earlier visit) — ours to pick */
  others?: number;
  /** D11: the consent, kept by the upload screen (asked once for both finishes) */
  agree: boolean;
  setAgree: (on: boolean) => void;
  finishError?: string;
}) {
  const it = items[at];
  const video = useRef<HTMLVideoElement>(null);
  const file = it?.file;
  const url = useMemo(() => (file ? urlOf(file) : ""), [file]);
  // the playing time of this item (a new item starts at 0)
  const [m, setM] = useState({ key: "", now: 0, dur: 0, bad: false });
  const cur = m.key === it?.key ? m : { key: it?.key ?? "", now: 0, dur: 0, bad: false };
  const { now, dur } = cur;
  const setMedia = (patch: Partial<typeof m>) => {
    const key = it?.key ?? "";
    setM((p) => ({ ...(p.key === key ? p : { key, now: 0, dur: 0, bad: false }), ...patch }));
  };
  // a part begun with [여기부터] and not ended yet
  const [open, setOpen] = useState<{ key: string; in: number; thumb: string } | null>(null);
  const openHere = open && open.key === it?.key ? open : null;
  const [hint, setHint] = useState("");

  /** Ends the open part (at `end`, or openSec after its start when the customer went on without [여기까지]). */
  function closeOpen(end?: number) {
    if (!openHere || !it) return;
    const limit = cur.dur || Infinity;
    const out = Math.min(limit, end ?? openHere.in + MARK.openSec);
    if (out - openHere.in >= MARK.minSec) onParts(it.key, [...it.parts, { in: openHere.in, out: +out.toFixed(1), thumb: openHere.thumb }].sort((a, b) => a.in - b.in));
    setOpen(null);
  }
  const go = (n: number) => {
    closeOpen();
    setHint("");
    setAt(n);
  };

  function start() {
    const v = video.current;
    if (!v || !it) return;
    const t = Math.max(0, +(v.currentTime - MARK.beforeSec).toFixed(1));
    setOpen({ key: it.key, in: t, thumb: thumbOf(v) });
    setHint("");
    if (v.paused) void v.play().catch(() => {}); // stopped: mark this place and start playing
  }
  function end() {
    const v = video.current;
    if (!v || !openHere) return;
    const t = +v.currentTime.toFixed(1);
    if (t - openHere.in < MARK.minSec + MARK.beforeSec) {
      setHint("시작한 곳보다 조금 뒤에서 [여기까지]를 눌러 주세요.");
      return;
    }
    closeOpen(t);
    setHint("");
  }

  const chosenItems = items.filter((x) => x.parts.length && !x.dropped);
  const partCount = chosenItems.reduce((n, x) => n + (x.photo ? 1 : x.parts.length), 0);
  // DEC-054: up to 20 minutes in all — the customer's parts past it are not taken (the questions page says so too)
  const pickedSec = items.filter((x) => !x.dropped).reduce((n, x) => n + x.parts.reduce((m, p) => m + p.out - p.in, 0), 0);
  const overMax = pickedSec > MARK.maxSec;
  const droppedN = items.filter((x) => x.dropped).length;
  const leftN = items.length - chosenItems.length - droppedN;
  const marked = !!it && (it.parts.length > 0 || !!openHere);
  const nextName = at + 1 < items.length ? (items[at + 1].photo ? "사진" : "영상") : "";

  return (
    <section className="k-pick" aria-label="장면 고르기">
      <div className="k-pick-top">
        <span className="k-mute k-small">{progress}</span>
        {it && (
          <button
            type="button"
            className="k-pick-rest"
            onClick={() => go(items.length)}
          >
            나머지는 맡길게요
          </button>
        )}
      </div>
      {stopped > 0 && (
        <div className="k-warn" role="alert" style={{ marginBottom: 10 }}>
          영상 {stopped}개가 올라가지 않았어요. 다시 고르시거나 목록에서 [빼기]를 눌러 주세요.{" "}
          <button type="button" className="k-link" onClick={onClose}>
            올린 파일 목록 보기
          </button>
        </div>
      )}

      {!it ? (
        <div className="k-pick-end">
          <h2>다 보셨어요</h2>
          <p>
            고르신 곳 {partCount}곳{pickedSec >= 60 ? ` (약 ${Math.round(pickedSec / 60)}분)` : ""} · 뺀 {droppedN ? `영상 ${droppedN}개` : "것 없음"} · 나머지 {leftN + others}개는 저희가 골라요
            {others > 0 && <small className="k-mute"> (Google 포토·먼저 올리신 것 {others}개 포함)</small>}
          </p>
          {refused > 0 && <p className="k-mute k-small">받을 수 없는 파일 {refused}개는 빼고 만들어요.</p>}
          {overMax && <p className="k-note">{Math.round(MARK.maxSec / 60)}분까지 만들 수 있어요. [← 이전]으로 가서 고른 곳을 줄여 주세요.</p>}
          {agree ? (
            <p className="k-mute k-small">✓ 원본은 이 영상에만 쓰고, 받으신 뒤 {keepDays}일에 지우는 데 동의하셨어요.</p>
          ) : (
            <label className="k-checkrow" style={{ marginTop: 12 }}>
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} disabled={!!finishing} />
              <span className="k-small">
                올린 영상과 사진은 이 영상을 만드는 데만 써요. 영상을 받으신 뒤 {keepDays}일이 지나면 원본은 지워요(7일 전에 문자로 알려 드려요). 이렇게 하는 데 동의해요.
              </span>
            </label>
          )}
          <button type="button" className="k-btn k-primary" onClick={onFinish} disabled={!agree || overMax || !!finishing}>
            {finishing ? "잠시만요…" : "이대로 편집 맡기기"}
          </button>
          {finishing && <p className="k-mute k-small">{finishing}</p>}
          {finishError && <p className="k-warn">{finishError}</p>}
          {!agree && !finishing && <p className="k-mute k-small">동의에 표시하시면 눌러져요.</p>}
          <button type="button" className="k-pick-prev" onClick={onClose}>
            올린 파일 목록 보기
          </button>
          {items.length > 0 && (
            <button type="button" className="k-pick-prev" onClick={() => go(items.length - 1)}>
              ← 이전 {items[items.length - 1].photo ? "사진" : "영상"}
            </button>
          )}
        </div>
      ) : (
        <>
          <p className="k-pick-h">
            {it.photo ? "사진" : "영상"} {at + 1} / {items.length}
            {whenOf(it.file) ? ` · ${whenOf(it.file)}` : ""}
          </p>
          {it.dropped ? (
            <div className="k-pick-dropped">
              <p>이 {it.photo ? "사진" : "영상"}은 뺐어요. 영상에 넣지 않아요.</p>
              <button type="button" className="k-btn k-white" onClick={() => onDrop(it.key, false)}>
                다시 넣기
              </button>
              <button type="button" className="k-btn k-primary" onClick={() => go(at + 1)}>
                다음 {nextName} →
              </button>
            </div>
          ) : (
            <>
              <p className="k-mute k-small" style={{ margin: "0 0 6px" }}>
                {it.photo ? "좋은 사진이면 좋아요를 누르세요" : "쓰고 싶은 곳에서 [여기부터], 끝나는 곳에서 [여기까지]를 누르세요. 여러 곳을 고르셔도 돼요."}
              </p>
              {it.photo ? (
                cur.bad ? (
                  <div className="k-pick-media k-pick-noimg">{it.file.name}</div>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="k-pick-media" src={url || undefined} alt="" onError={() => setMedia({ bad: true })} />
                )
              ) : (
                <>
                  <p className="k-pick-time" aria-live="off">
                    {mmss(now)} / {dur ? mmss(dur) : "--:--"}
                  </p>
                  <video
                    ref={video}
                    className="k-pick-media"
                    src={url || undefined}
                    controls
                    playsInline
                    preload="metadata"
                    onTimeUpdate={(e) => setMedia({ now: e.currentTarget.currentTime })}
                    onLoadedMetadata={(e) => setMedia({ dur: Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0 })}
                    onEnded={(e) => openHere && closeOpen(e.currentTarget.duration)}
                  />
                </>
              )}

              {it.photo ? (
                <button
                  type="button"
                  className={`k-btn k-pick-start${it.parts.length ? " on" : ""}`}
                  onClick={() => onParts(it.key, it.parts.length ? [] : [{ in: 0, out: MARK.photoSec, thumb: "" }])}
                >
                  ❤ {it.parts.length ? "좋아요 했어요 (다시 누르면 취소)" : "좋아요"}
                </button>
              ) : (
                <div className="k-pick-marks">
                  <button type="button" className="k-btn k-pick-start" onClick={start} disabled={!!openHere}>
                    <span className="k-pick-ico" aria-hidden>
                      ▶
                    </span>
                    <span>
                      여기부터
                      <small>{openHere ? `${mmss(openHere.in)}부터` : mmss(Math.max(0, now - MARK.beforeSec))}</small>
                    </span>
                  </button>
                  <button type="button" className="k-btn k-pick-stop" onClick={end} disabled={!openHere}>
                    <span className="k-pick-ico" aria-hidden>
                      ■
                    </span>
                    <span>
                      여기까지
                      <small>{openHere ? mmss(now) : "먼저 [여기부터]"}</small>
                    </span>
                  </button>
                </div>
              )}
              {hint && <p className="k-warn">{hint}</p>}

              {marked && !it.photo && (
                <div className="k-pick-liked">
                  <p>고르신 곳 {it.parts.length + (openHere ? 1 : 0)}곳 · 이 영상은 고르신 곳만 넣어요</p>
                  <ul>
                    {it.parts.map((p) => (
                      <li key={`${p.in}-${p.out}`}>
                        {p.thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.thumb} alt="" />
                        ) : (
                          <span className="k-pick-nothumb">▶</span>
                        )}
                        <span>
                          {mmss(p.in)} ~ {mmss(p.out)}
                          <small> · {secText(p.out - p.in)}</small>
                        </span>
                        <button type="button" onClick={() => onParts(it.key, it.parts.filter((x) => x !== p))}>
                          취소
                        </button>
                      </li>
                    ))}
                    {openHere && (
                      <li className="open">
                        {openHere.thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={openHere.thumb} alt="" />
                        ) : (
                          <span className="k-pick-nothumb">▶</span>
                        )}
                        <span>
                          {mmss(openHere.in)} ~ <small>끝을 눌러 주세요</small>
                        </span>
                        <button type="button" onClick={() => setOpen(null)}>
                          취소
                        </button>
                      </li>
                    )}
                  </ul>
                  {openHere && <p className="k-mute k-small">[여기까지]를 안 누르고 넘어가시면 {MARK.openSec}초만 써요.</p>}
                </div>
              )}
              {it.photo && it.parts.length > 0 && (
                <div className="k-pick-liked">
                  <p>이 사진은 꼭 넣어요</p>
                </div>
              )}

              <div className="k-pick-row">
                {!marked && (
                  <button
                    type="button"
                    className="k-btn k-white"
                    onClick={() => {
                      onDrop(it.key, true);
                      go(at + 1);
                    }}
                  >
                    ✕ 이 {it.photo ? "사진" : "영상"} 빼기
                  </button>
                )}
                <button type="button" className="k-btn k-primary" onClick={() => go(at + 1)}>
                  다음 {nextName} →
                </button>
              </div>
              {!marked && <p className="k-mute k-small">아무것도 안 누르고 다음으로 가시면 저희가 골라요.</p>}
            </>
          )}
          {at > 0 && (
            <button type="button" className="k-pick-prev" onClick={() => go(at - 1)}>
              ← 이전 {items[at - 1].photo ? "사진" : "영상"}
            </button>
          )}
        </>
      )}
    </section>
  );
}
