import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Opening, Shell } from "@/components/v9/Shell";
import { ConfirmButton, Submit } from "@/components/v9/Client";
import { currentAccountOnce, emptyDraft, laneOf, openDraft } from "@/lib/customer";
import { continueStory, stopAndStart } from "@/app/start/actions";
import { SERVICES, serviceOf } from "@/lib/services";
import { db } from "@/lib/db";
import { Icon } from "@/components/v9/Icons";
import { startsWithKeep } from "@/lib/keep/choose";
import { KeepVideos } from "@/components/v9/ServiceMenu";
import { KeepCard } from "@/components/v9/KeepCard";
import { keepOpenForAll } from "@/lib/keep/rules";

/**
 * [+ 새 이야기]: choose what to make. DEC-045 (Tim 2026-12-06): one story being written at a time, so a service picked
 * (?service=…) with one of its kind still being written asks here: go on with it, or put it aside (kept, not deleted)
 * and start a new one. Paid stories don't count.
 */
async function NewInner({ searchParams }: { searchParams: Promise<{ service?: string }> }) {
  const a = await currentAccountOnce();
  if (!a) redirect("/start");
  const picked = serviceOf((await searchParams).service); // picked on the first page, kept for [그만두고 새로 시작]
  // Tim 2026-12-15: an edit is only asked about another edit, a story only about another story
  // [+ 새 이야기] (nothing picked yet) opens the choice at once; what is being made stays in 내 영상
  const open = picked ? await openDraft(a.id, undefined, undefined, laneOf(picked.kind)) : null;
  // A1 (Tim 2026-12-13): a story with nothing in it is not "쓰던 이야기" — the three services instead
  const draft = open && !(await emptyDraft(open.id)) ? open : null;
  // Tim 2026-12-11: say which story it is — the service and how it begins
  const first = draft ? await db.telling.findFirst({ where: { projectId: draft.id, part: "story", excluded: false }, orderBy: { createdAt: "asc" } }) : null;
  const svc = draft ? serviceOf(draft.service) : null;
  // 이야기 그림 영상 / 내가 말하는 영상 start from the shelf, so the yes only puts the old one aside (clips start here)
  const fromKeep = !!picked && startsWithKeep(picked.id, null);
  return (
    <Shell who="새 이야기" back="/my">
      {draft ? (
        <>
          <h1>{svc?.id === "clips" ? "만들던 편집 영상이 있어요" : "쓰던 이야기가 있어요"}</h1>
          <p className="k-lead">‘{draft.topic ?? "새 이야기"}’{svc && <span className="k-mute"> · {svc.name}</span>}</p>
          {first && <p className="k-quote">{first.kind === "voice" ? (first.text ? `“${first.text.slice(0, 60)}${first.text.length > 60 ? "…" : ""}”` : "🎤 녹음해 두신 말씀이 있어요") : `“${(first.text ?? "").slice(0, 60)}${(first.text ?? "").length > 60 ? "…" : ""}”`}</p>}
          <p className="k-mute">시작하기 전의 영상은 한 번에 하나씩 만들어요.</p>
          <form action={continueStory.bind(null, draft.id)} style={{ marginTop: 18 }}>
            <Submit>이어서 하기</Submit>
          </form>
          <div style={{ marginTop: 12 }}>
            <ConfirmButton
              className="k-btn k-white"
              label="그만두고 새로 시작"
              title="쓰던 이야기를 그만둘까요?"
              body={fromKeep ? "지금 쓰던 영상을 그만두면, 이야기를 다시 고르실 수 있어요." : picked ? `그만둔 이야기는 내 영상에 남아요. 새로 ‘${picked.name}’을 시작해요.` : "그만둔 이야기는 내 영상에 남아요."}
              yes={fromKeep ? "네, 그만둘게요" : "네, 새로 시작할게요"}
              no="아니요"
              action={stopAndStart.bind(null, draft.id, picked?.id ?? null)}
            />
          </div>
        </>
      ) : (
        <>
          <h1>어떤 영상을 만들까요?</h1>
          {/* Tim 2026-12-11: the same three services as the main page; the steps follow the one picked.
              Tim 2026-12-14: 말씀만 하세요 first, as on the main page */}
          <KeepCard openForAll={keepOpenForAll()} variant="new">
            <KeepVideos />
          </KeepCard>
          {SERVICES.filter((s) => s.id === "clips").map((s) => (
            <a key={s.id} className="k-opt" href={`/api/choose?service=${s.id}`} style={{ marginTop: 12 }}>
              <span className="k-opt-ic">
                <Icon name={s.gets[0].icon} />
              </span>
              <span className="k-opt-t">
                <b>{s.name}</b>
                <span>{s.line}</span>
              </span>
              <span className="k-opt-end">
                <Icon name="chev" />
              </span>
            </a>
          ))}
        </>
      )}
    </Shell>
  );
}

export default function NewStory({ searchParams }: { searchParams: Promise<{ service?: string }> }) {
  return (
    <Suspense fallback={<Opening />}>
      <NewInner searchParams={searchParams} />
    </Suspense>
  );
}
