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
      <Part at="new" icon="mic" title="새 이야기">
        {canNew ? (
          <div className="pk-item">
            <p className="pk-say">지금 새로 말씀해 주세요.</p>
            <a className="k-btn k-primary" href={recordPath(service)}>
              녹음하기
            </a>
          </div>
        ) : (
          <p className="pk-item pk-say">
            이번 달 이야기 {keepMonthlyLimit()}개를 다 쓰셨어요. {list.length ? "저장한 이야기로 만드실 수 있어요." : "다음 달 1일에 다시 하실 수 있어요."}
          </p>
        )}
      </Part>
      {doing.length > 0 && (
        <Part at="doing" icon="clock" title="하던 이야기" count={doing.length}>
          {doing.map((x) => (
            <article key={x.id} className="pk-item">
              <h3>{doingName(x)}</h3>
              <p>{keptMeta({ keptAt: x.begun, seconds: x.seconds })}</p>
              <a className="k-btn k-primary" href={`/api/keep/start?for=${service}&id=${x.id}`}>
                이어서 하기
              </a>
            </article>
          ))}
        </Part>
      )}
      {list.length > 0 && (
        <Part at="kept" icon="book" title="저장한 이야기" count={list.length}>
          {list.map((x) => (
            <article key={x.id} className="pk-item">
              <h3>
                {x.title}
                {x.part && ` ${x.part}편`}
              </h3>
              <p>{keptMeta(x)}</p>
              <KeepVideoPick keptId={x.id} service={service} label="이 이야기로 만들기" />
            </article>
          ))}
        </Part>
      )}
      <p className="k-mute" style={{ textAlign: "center", marginTop: 18 }}>{a?.pilotFree ? "시범 기간이라 영상도 무료로 만들어 드려요." : "마지막에 값을 확인하고 결제해요."}</p>
    </Shell>
  );
}

/** One of the three kinds of story, each a card in its own colour with an icon, as on the first page (Tim 2026-12-16). */
function Part({ at, icon, title, count, children }: { at: "new" | "doing" | "kept"; icon: string; title: string; count?: number; children: ReactNode }) {
  return (
    <section className="pk" data-at={at} aria-labelledby={`pk-${at}`}>
      <h2 id={`pk-${at}`}>
        <Icon name={icon} />
        <span>{title}</span>
        {count && count > 1 ? <small>{count}개</small> : null}
      </h2>
      {children}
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
