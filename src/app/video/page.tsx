import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { Icon } from "@/components/v9/Icons";
import { Opening, Shell } from "@/components/v9/Shell";
import { KeepVideoPick } from "@/app/keep/KeepVideoButtons";
import { currentAccountOnce } from "@/lib/customer";
import { asVideoChoice } from "@/lib/keep/choose";
import { pickList, recordPath } from "@/lib/keep/pick";
import { keepMonthlyLimit, keptMeta } from "@/lib/keep/rules";
import { canStartNew, keepOpen, type OpenKeep } from "@/lib/keep/story";
import { serviceOf, serviceTag } from "@/lib/services";

/**
 * Tim 2026-12-15 (DESIGN-영상먼저고르기-v1): the video is picked first, then the story it is made from — a new one told
 * now, one in progress, or a kept one. Login needed (/api/choose remembers the video through it).
 * Tim 2026-12-16: this is a list, so it needs something to list. With no story yet it goes straight to the recording
 * (videoEntry), and a story begun with nothing recorded is never offered as "하던 이야기".
 */

type Search = Promise<Record<string, string | string[] | undefined>>;

async function PickInner({ searchParams }: { searchParams: Search }) {
  const service = asVideoChoice((await searchParams).service);
  if (!service) redirect("/?home=1");
  const a = await currentAccountOnce();
  if (!a) redirect(`/api/choose?service=${service}`);
  const [list, open] = await Promise.all([pickList(a.id), keepOpen(a.id)]);
  const doing = open.filter((x) => !x.empty);
  const canNew = await canStartNew(a.id, open);
  if (!list.length && !doing.length && canNew) redirect(recordPath(service));
  return (
    <Shell who={serviceOf(service)!.name} back="/?home=1" service={serviceTag({ service })}>
      <h1>어떤 이야기로 만들까요?</h1>
      {/* Tim 2026-12-18: 새 이야기 big (a card with the page's one filled button), 하던·저장한 이야기 small (rows with a
          white button) — told apart by their shape, not by colour */}
      <section className="k-keepc pk-new" aria-labelledby="pk-new-h">
        <div className="k-keepc-top">
          <span className="k-keepc-ic" aria-hidden>
            <Icon name="mic" />
          </span>
          <h2 id="pk-new-h">새 이야기</h2>
        </div>
        {canNew ? (
          <>
            <p className="k-keepc-say">지금 새로 말씀해 주세요.</p>
            <a className="k-btn k-primary" href={recordPath(service)} style={{ marginTop: 14 }}>
              녹음하기
            </a>
          </>
        ) : (
          <p className="k-keepc-say">
            이번 달 이야기 {keepMonthlyLimit()}개를 다 쓰셨어요. {list.length ? "아래 저장한 이야기로 만드실 수 있어요." : "다음 달 1일에 다시 하실 수 있어요."}
          </p>
        )}
      </section>
      {doing.length > 0 && (
        <Part at="doing" icon="clock" title="하던 이야기" count={doing.length}>
          {doing.map((x) => (
            <li key={x.id} className="pk-row">
              <div className="pk-t">
                <h3>{doingName(x)}</h3>
                <p>{keptMeta({ keptAt: x.begun, seconds: x.seconds })}</p>
              </div>
              <a className="k-btn k-white pk-go" href={`/api/keep/start?for=${service}&id=${x.id}`}>
                이어서 하기
              </a>
            </li>
          ))}
        </Part>
      )}
      {list.length > 0 && (
        <Part at="kept" icon="book" title="저장한 이야기" count={list.length}>
          {list.map((x) => (
            <li key={x.id} className="pk-row">
              <div className="pk-t">
                <h3>
                  {x.title}
                  {x.part && ` ${x.part}편`}
                </h3>
                <p>{keptMeta(x)}</p>
              </div>
              <KeepVideoPick
                keptId={x.id}
                service={service}
                small
                label={
                  <>
                    만들기<span className="k-sr"> — {x.title}</span>
                  </>
                }
              />
            </li>
          ))}
        </Part>
      )}
      <p className="k-mute" style={{ textAlign: "center", marginTop: 18 }}>{a?.pilotFree ? "시범 기간이라 영상도 무료로 만들어 드려요." : "마지막에 값을 확인하고 결제해요."}</p>
    </Shell>
  );
}

/** 하던 이야기 / 저장한 이야기: a plain white list under a small heading (Tim 2026-12-18; they were coloured cards). */
function Part({ at, icon, title, count, children }: { at: "doing" | "kept"; icon: string; title: string; count?: number; children: ReactNode }) {
  return (
    <section className="pk" data-at={at} aria-labelledby={`pk-${at}`}>
      <h2 id={`pk-${at}`}>
        <Icon name={icon} />
        <span>{title}</span>
        {count && count > 1 ? <small>{count}개</small> : null}
      </h2>
      <ul className="pk-list">{children}</ul>
    </section>
  );
}

/** A story in progress has no title yet: its first words say which one it is. */
const doingName = (x: OpenKeep) =>
  x.title ? `${x.title}${x.part ? ` ${x.part}편` : ""}` : x.words ? `“${x.words.slice(0, 24)}${x.words.length > 24 ? "…" : ""}”` : "녹음하던 이야기";

/** making the video copies recordings and can take up to ~3 minutes (as on /keep) */
export const maxDuration = 300;

export default function VideoPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Opening />}>
      <PickInner searchParams={searchParams} />
    </Suspense>
  );
}
