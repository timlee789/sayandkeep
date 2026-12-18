import type { ReactNode } from "react";
import { Icon } from "@/components/v9/Icons";
import { SheetButton } from "@/components/v9/Client";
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
  owner = false,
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
  /** the owner's card: [▶ 듣기] and [⋯ 더 보기]; PDF, 글 읽기 and the rows (children) open from 더 보기 */
  owner?: boolean;
}) {
  return (
    <article className="k-kcard">
      <h2 className="k-kcard-title">{title}</h2>
      <p className="k-kcard-meta">
        <span>{meta}</span>
        {flag && <span className="k-kcard-flag">{flag}</span>}
      </p>
      {owner ? (
        <KeepListenMore title={title} pieces={pieces} pdf={pdf} paragraphs={paragraphs}>
          {children}
        </KeepListenMore>
      ) : (
        <>
          <KeepListenRead pieces={pieces} pdf={pdf} paragraphs={paragraphs} />
          {children}
        </>
      )}
    </article>
  );
}

/**
 * 시니어 UI 2단계 (Tim 2026-12-18, 검토 보관함): a card had seven buttons and 지우기 in red at its foot. Now [▶ 듣기] — what
 * people come for — and [⋯ 더 보기]; PDF, 글 읽기, 영상으로 만들기, 바꾸기 and 지우기 open from there.
 */
function KeepListenMore({ title, pieces, pdf, paragraphs, children }: { title: string; pieces: string[]; pdf: string; paragraphs: string[]; children?: ReactNode }) {
  return (
    <div className="k-kcard-acts">
      <KeepPlayer pieces={pieces} />
      <SheetButton label={<><span aria-hidden>⋯</span> 더 보기</>} className="k-btn k-white k-morebtn">
        <h3>{title}</h3>
        <a className="k-btn k-white" href={pdf}>
          <Icon name="download" /> 글을 PDF로 받기
        </a>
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
      </SheetButton>
    </div>
  );
}

/** 듣기 and PDF side by side, then 글 읽기: the same for a one-part story and for each part of a longer title. */
function KeepListenRead({ pieces, pdf, paragraphs }: { pieces: string[]; pdf: string; paragraphs: string[] }) {
  return (
    <>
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
    </>
  );
}

/** A title told in more than one part: the name once, then each part (KeepPartSection), then rows for the whole title. */
export function KeepTitleCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="k-kcard k-kcard-parts">
      <h2 className="k-kcard-title">{title}</h2>
      {children}
    </article>
  );
}

/**
 * One part inside KeepTitleCard: "1편", "2편"… with its own 듣기, PDF and 글 읽기 (as a one-part card has).
 * Without pieces/pdf (a part still being told) only the heading, meta and children are shown.
 */
export function KeepPartSection({
  no,
  meta,
  flag,
  kept,
  children,
  owner = false,
}: {
  no: number;
  /** e.g. "12월 14일 · 2분"; none for a part still being told */
  meta?: string;
  flag?: string;
  kept?: { pieces: string[]; pdf: string; paragraphs: string[] };
  children?: ReactNode;
  owner?: boolean;
}) {
  return (
    <section className="k-kpart" aria-label={`${no}편`}>
      <h3 className="k-kpart-h">{no}편</h3>
      {(meta || flag) && (
        <p className="k-kcard-meta">
          {meta && <span>{meta}</span>}
          {flag && <span className="k-kcard-flag">{flag}</span>}
        </p>
      )}
      {kept && owner ? (
        <KeepListenMore title={`${no}편`} {...kept}>
          {children}
        </KeepListenMore>
      ) : (
        <>
          {kept && <KeepListenRead {...kept} />}
          {children}
        </>
      )}
    </section>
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
