import { Suspense } from "react";
import { redirect } from "next/navigation";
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
      {canNew ? (
        <a className="k-btn k-primary" href={recordPath(service)} style={{ marginTop: 12 }}>
          새 이야기 녹음하기
        </a>
      ) : (
        <p className="k-warn">
          이번 달 이야기 {keepMonthlyLimit()}개를 다 쓰셨어요. {list.length ? "저장한 이야기로 만드실 수 있어요." : "다음 달 1일에 다시 하실 수 있어요."}
        </p>
      )}
      {doing.length > 0 && (
        <>
          <h2 className="k-vsub">하던 이야기</h2>
          {doing.map((x) => (
            <article key={x.id} className="k-kcard">
              <h3 className="k-kcard-title">{doingName(x)}</h3>
              <p className="k-kcard-meta">{keptMeta({ keptAt: x.begun, seconds: x.seconds })}</p>
              <a className="k-btn k-white" href={`/api/keep/start?for=${service}&id=${x.id}`} style={{ margin: "14px 0 16px" }}>
                이어서 하기
              </a>
            </article>
          ))}
        </>
      )}
      {list.length > 0 && (
        <>
          <h2 className="k-vsub">저장한 이야기</h2>
          {list.map((x) => (
            <article key={x.id} className="k-kcard">
              <h3 className="k-kcard-title">
                {x.title}
                {x.part && ` ${x.part}편`}
              </h3>
              <p className="k-kcard-meta">{keptMeta(x)}</p>
              <KeepVideoPick keptId={x.id} service={service} label="이 이야기로" />
            </article>
          ))}
        </>
      )}
      <p className="k-mute" style={{ textAlign: "center", marginTop: 18 }}>마지막에 값을 확인하고 결제해요.</p>
    </Shell>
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
