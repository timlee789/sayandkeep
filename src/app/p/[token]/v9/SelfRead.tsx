"use client";

import { useEffect, useRef, useState } from "react";
import { Sheet, Submit } from "@/components/v9/Client";
import { Icon } from "@/components/v9/Icons";
import SceneRecorder from "@/components/SceneRecorder";
import { doneScriptRead } from "../v9actions";
import { PlayButton } from "@/components/v9/Senior";

type Part = { no: number; text: string; sec: number; readId: string | null };

/**
 * Tim 2026-12-06: 3 대본 녹음 — [내 목소리] opens the decided script in a popup and the customer reads it,
 * one part (about 30 seconds) at a time: [읽기 시작] → [다 읽었어요] → listen → [좋아요, 다음으로] / [다시 읽기].
 * The whole script is on the screen; the part to read now is marked. When every part is read,
 * [다 읽었어요 · 다음 단계로] saves 내 목소리 and goes on to 4 영상 준비.
 */
export function SelfReadRow({ token, name, says, on, parts }: { token: string; name: string; says: string; on: boolean; parts: Part[] }) {
  const [open, setOpen] = useState(false);
  const now = useRef<HTMLDivElement | null>(null);
  const cur = parts.find((p) => !p.readId) ?? null;
  const done = parts.filter((p) => p.readId).length;
  const all = parts.length > 0 && !cur;
  const pct = parts.length ? Math.round((done / parts.length) * 100) : 0;

  // the part to read now stays in sight (after each [좋아요, 다음으로] the next one comes up)
  useEffect(() => {
    if (open) now.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [open, cur?.no]);

  const file = (id: string) => `/api/file/read/${id}?t=${encodeURIComponent(token)}`;
  const time = (sec: number) => (sec < 45 ? `${Math.max(5, Math.round(sec / 5) * 5)}초쯤` : "1분쯤");

  return (
    <>
      <button type="button" className={`k-opt${on ? " on" : ""}`} aria-pressed={on} onClick={() => setOpen(true)}>
        <span className="k-opt-ic">
          <Icon name="mic" />
        </span>
        <span className="k-opt-t">
          <b>{name}</b>
          <span>{all ? "다 읽었어요 · 눌러서 다시 들어 보세요" : done > 0 ? `${parts.length}개 중 ${done}개 읽었어요` : says}</span>
        </span>
        <span className="k-opt-end">
          <Icon name={on ? "check" : "chev"} />
        </span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <h3>대본을 소리 내어 읽어 주세요</h3>
        <p className="k-mute k-small" style={{ margin: 0 }}>
          {all ? "다 읽으셨어요. 아래 버튼을 눌러 주세요." : `${parts.length}번 나누어서 녹음을 합니다.`}
        </p>
        <div className="k-read-pos">
          <div className="k-meter" role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={parts.length} aria-label="읽은 부분">
            <i style={{ width: `${pct}%` }} />
          </div>
          <span>
            <b>{done}</b> / {parts.length}
          </span>
        </div>
        {parts.map((p) => {
          const isNow = cur?.no === p.no;
          return (
            <div key={p.no} ref={isNow ? now : undefined} className={`k-read${p.readId ? " ok" : ""}${isNow ? " k-read-now" : ""}`} style={!p.readId && !isNow ? { opacity: 0.6 } : undefined}>
              <span className="k-read-no">
                {p.no} / {parts.length} · {p.readId ? "✓ 읽었어요" : time(p.sec)}
              </span>
              <p className="k-read-text">{p.text}</p>
              {p.readId && (
                <>
                  <PlayButton src={file(p.readId)} label="읽은 것 들어 보기" />
                  <SceneRecorder token={token} sceneId="" redo kit="k" to={{ endpoint: "script-read", fields: { partNo: String(p.no) } }} />
                </>
              )}
              {isNow && <SceneRecorder key={p.no} token={token} sceneId="" kit="k" to={{ endpoint: "script-read", fields: { partNo: String(p.no) } }} />}
            </div>
          );
        })}
        {!all && (
          <details className="k-fold" style={{ marginTop: 12 }}>
            <summary>잘 녹음하는 법</summary>
            조용한 방에서, 휴대폰을 입에서 한 뼘쯤 떨어뜨리고, 평소 말하듯 천천히 읽어 주세요. 틀리면 [다시 읽기]를 누르고 그 부분만 처음부터 읽으시면 돼요.
          </details>
        )}
        {all && (
          <form action={doneScriptRead.bind(null, token)}>
            <Submit className="k-btn k-next">
              <Icon name="check" /> 다 읽었어요 · 다음 단계로 <Icon name="chev" />
            </Submit>
          </form>
        )}
        <button type="button" className="k-btn k-white" style={{ marginTop: 14 }} onClick={() => setOpen(false)}>
          닫기
        </button>
      </Sheet>
    </>
  );
}
