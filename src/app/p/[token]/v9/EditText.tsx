"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Sheet, Submit } from "@/components/v9/Client";

/**
 * Tim 2026-12-04: the text is shown ready to edit. The customer fixes words by hand, then decides.
 * Paragraphs are kept apart by an empty line. Every button sends what is in the box now.
 *
 * buttons: the decisions under the box. `confirm` asks once before sending (the text is fixed after that).
 */
export type EditChoice = {
  label: ReactNode;
  action: (f: FormData) => Promise<void>;
  primary?: boolean;
  link?: boolean;
  confirm?: { title: string; body: string; yes: string };
  /** send the box's text with it (false: the button ignores the edits, e.g. "말씀 그대로" on the polished text) */
  withText?: boolean;
};

export function EditText({ title, initial, choices, foot }: { title: string; initial: string; choices: EditChoice[]; foot?: ReactNode }) {
  const [text, setText] = useState(initial);
  const [ask, setAsk] = useState<number | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const changed = text.replace(/\s+/g, " ").trim() !== initial.replace(/\s+/g, " ").trim();

  // grow with the text, so the whole story can be read without a small scrolling box
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 4}px`;
  }, [text]);

  const pick = choices[ask ?? -1];
  return (
    <>
      <div className="k-text k-edit">
        <p style={{ fontWeight: 800, margin: "0 0 6px" }}>{title}</p>
        <textarea ref={box} value={text} onChange={(e) => setText(e.target.value)} aria-label="글 고치기" spellCheck={false} />
      </div>
      <p className="k-mute k-small" style={{ margin: "6px 0 0" }}>
        ✏️ 글을 눌러 직접 고치실 수 있어요.{" "}
        {changed && (
          <>
            <b style={{ color: "var(--teal)" }}>고친 곳이 있어요.</b>{" "}
            <button type="button" className="k-link" onClick={() => setText(initial)}>
              처음대로
            </button>
          </>
        )}
      </p>
      {foot}
      <div className="k-stack" style={{ marginTop: 16 }}>
        {choices.map((c, i) =>
          c.confirm ? (
            <button key={i} type="button" className={c.link ? "k-link" : c.primary ? "k-btn k-primary" : "k-btn k-white"} onClick={() => setAsk(i)}>
              {c.label}
            </button>
          ) : (
            <form key={i} action={c.action}>
              {c.withText !== false && <input type="hidden" name="text" value={text} />}
              <Submit className={c.link ? "k-link" : c.primary ? "k-btn k-primary" : "k-btn k-white"}>{c.label}</Submit>
            </form>
          ),
        )}
      </div>
      <Sheet open={Boolean(pick?.confirm)} onClose={() => setAsk(null)} center>
        {pick?.confirm && (
          <>
            <h3>{pick.confirm.title}</h3>
            <p style={{ margin: 0 }}>
              {pick.confirm.body}
              {changed && pick.withText !== false && (
                <>
                  <br />
                  <b>직접 고치신 글로 정해요.</b>
                </>
              )}
            </p>
            <form action={pick.action} className="k-stack">
              {pick.withText !== false && <input type="hidden" name="text" value={text} />}
              <Submit>{pick.confirm.yes}</Submit>
            </form>
            <button type="button" className="k-btn k-white" onClick={() => setAsk(null)}>
              아니요
            </button>
          </>
        )}
      </Sheet>
    </>
  );
}
