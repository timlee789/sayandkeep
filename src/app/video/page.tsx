import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Opening, Shell } from "@/components/v9/Shell";
import { KeepVideoPick } from "@/app/keep/KeepVideoButtons";
import { currentAccountOnce } from "@/lib/customer";
import { asVideoChoice } from "@/lib/keep/choose";
import { pickList } from "@/lib/keep/pick";
import { keptMeta } from "@/lib/keep/rules";
import { keepInProgress, keepUsage } from "@/lib/keep/story";
import { serviceOf, serviceTag } from "@/lib/services";

/**
 * Tim 2026-12-15 (DESIGN-영상먼저고르기-v1): the video is picked first, then the story it is made from — a new one told
 * now, or a kept one. Login needed (/api/choose remembers the video through it).
 */

type Search = Promise<Record<string, string | string[] | undefined>>;

async function PickInner({ searchParams }: { searchParams: Search }) {
  const service = asVideoChoice((await searchParams).service);
  if (!service) redirect("/?home=1");
  const a = await currentAccountOnce();
  if (!a) redirect(`/api/choose?service=${service}`);
  const [list, usage, open] = await Promise.all([pickList(a.id), keepUsage(a.id), keepInProgress(a.id)]);
  const name = serviceOf(service)!.name;
  const full = !open && usage.used >= usage.limit;
  return (
    <Shell who={name} back="/?home=1" service={serviceTag({ service })}>
      <h1>{name}</h1>
      <p className="k-lead">어떤 이야기로 만들까요?</p>
      {full ? (
        <p className="k-warn">
          이번 달 이야기 {usage.limit}개를 다 쓰셨어요. {list.length ? "저장한 이야기로 만드실 수 있어요." : "다음 달 1일에 다시 하실 수 있어요."}
        </p>
      ) : (
        <a className="k-btn k-primary" href={`/api/keep/start?for=${service}`} style={{ marginTop: 12 }}>
          {open ? "하던 이야기 이어서 하기" : "새 이야기 녹음하기"}
        </a>
      )}
      {list.length > 0 && (
        <>
          <h2 style={{ marginTop: 24, fontWeight: 800 }}>저장한 이야기</h2>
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

/** making the video copies recordings and can take up to ~3 minutes (as on /keep) */
export const maxDuration = 300;

export default function VideoPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Opening />}>
      <PickInner searchParams={searchParams} />
    </Suspense>
  );
}
