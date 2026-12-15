import type { ReactNode } from "react";
import { Icon } from "@/components/v9/Icons";
import { KeepPlayer } from "./KeepPlayer";

/**
 * One kept story (Tim 2026-12-14 "카드 안 구조 개선 — 다 왼쪽으로 몰려 있고 어수선"): what it is, the two things
 * people do with it side by side (듣기, PDF), then full-width rows that open (글 읽기, ...). Used by 내 이야기 보관함
 * and the family page, so both look the same.
 */
export function KeepStoryCard({
  title,
  meta,
  flag,
  pieces,
  pdf,
  paragraphs,
  children,
}: {
  title: string;
  /** e.g. "12월 14일 · 2분" */
  meta: string;
  /** a quiet note on the story, e.g. "가족에게 안 보여요" */
  flag?: string;
  /** the recordings to play, in order */
  pieces: string[];
  pdf: string;
  paragraphs: string[];
  /** more rows under 글 읽기 */
  children?: ReactNode;
}) {
  return (
    <article className="k-kcard">
      <h2 className="k-kcard-title">{title}</h2>
      <p className="k-kcard-meta">
        <span>{meta}</span>
        {flag && <span className="k-kcard-flag">{flag}</span>}
      </p>
      <div className="k-kcard-acts">
        <KeepPlayer pieces={pieces} />
        <a className="k-btn k-white" href={pdf}>
          <Icon name="download" /> PDF 받기
        </a>
      </div>
      {paragraphs.length > 0 && (
        <KeepFold title="글 읽기">
          <div className="k-kread">
            {paragraphs.map((t, i) => (
              <p key={i}>{t}</p>
            ))}
          </div>
        </KeepFold>
      )}
      {children}
    </article>
  );
}

/** A full-width row of a story card that opens to show more. */
export function KeepFold({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <details className="k-kfold">
      <summary>
        {title}
        {note && <span className="k-kfold-n">{note}</span>}
      </summary>
      <div className="k-kfold-body">{children}</div>
    </details>
  );
}
