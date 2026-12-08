"use client";

import Link from "next/link";
import { useState } from "react";
import { Sheet } from "./Client";
import { partsFor, STEPS } from "./steps";
import { Icon } from "./Icons";

/**
 * The map at the top of every story screen (Tim 2026-12-01): the 4 steps, where you are now,
 * how much is left — and, when tapped, the whole way with links to 처음 화면, 내 이야기,
 * done parts (to look at again) and the 견본 for the parts still to come.
 */
export function StepMap({ token, at, waiting, account, making, photos = false }: { token: string; at: number; waiting: boolean; account: boolean; making?: string; photos?: boolean }) {
  const [open, setOpen] = useState(false);
  const PARTS = partsFor(making, photos);
  const now = PARTS[at];
  const leftForYou = PARTS.slice(at + 1).filter((p) => p.you && !p.maybe).length;
  const done = at >= PARTS.length - 1;
  return (
    <>
      <button type="button" className="k-steps k-steps-btn" onClick={() => setOpen(true)} aria-label={`지금 ${STEPS[now.step]} · 전체 순서 보기`}>
        {STEPS.map((t, i) => (
          <div key={t} className={i < now.step || done ? "done" : i === now.step ? "now" : ""} />
        ))}
      </button>
      {/* UI 새 옷 (2026-12-05): one short line — the step and where in it; "하실 일 n가지" moved into the map */}
      <button type="button" className="k-where" onClick={() => setOpen(true)}>
        <span>
          <b>{STEPS[now.step]}</b> · {now.title}
          {waiting && !done ? " · 저희가 하는 중" : ""}
        </span>
        <span className="k-where-r">{done ? "다 됐어요" : <Icon name="chev" />}</span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <h3>영상 만드는 순서</h3>
        <p className="k-mute" style={{ margin: 0 }}>
          {PARTS.length}가지 중 {at + 1}번째예요.{!done && leftForYou ? ` 하실 일이 ${leftForYou}가지 남았어요.` : ""} 하신 것은 모두 저장돼요.
        </p>
        <ol className="k-map">
          {PARTS.map((p, i) => {
            const state = i < at || done ? "done" : i === at ? "now" : "next";
            const first = i === 0 || PARTS[i - 1].step !== p.step;
            return (
              <li key={p.title} className={state}>
                {first && <span className="k-map-step">{p.step + 1}. {STEPS[p.step]}</span>}
                <div className="k-map-row">
                  <span className="k-map-dot" aria-hidden>{state === "done" ? "✓" : state === "now" ? "●" : "○"}</span>
                  <span className="k-map-t">
                    {p.title}
                    <small>
                      {state === "now" ? (waiting ? "저희가 하고 있어요" : "지금 여기예요") : p.you ? "하실 일" : "저희가 해요"}
                      {p.maybe ? " · 필요할 때만" : ""}
                    </small>
                  </span>
                  {state === "done" && p.look && (
                    <Link className="k-map-go" href={`/p/${token}/look?what=${p.look}`} onClick={() => setOpen(false)}>
                      보기
                    </Link>
                  )}
                  {state === "next" && first && (
                    <Link className="k-map-go" href={`/demo?step=${p.step}`} onClick={() => setOpen(false)}>
                      견본
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="k-row" style={{ marginTop: 12 }}>
          <Link className="k-btn k-white" href="/"><Icon name="home" /> 처음 화면</Link>
          {account ? <Link className="k-btn k-white" href="/my"><Icon name="book" /> 내 이야기</Link> : null}
        </div>
        <button type="button" className="k-btn k-primary" style={{ marginTop: 10 }} onClick={() => setOpen(false)}>
          지금 하던 곳으로
        </button>
      </Sheet>
    </>
  );
}
