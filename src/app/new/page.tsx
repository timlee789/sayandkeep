import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Opening, Shell } from "@/components/v9/Shell";
import { ConfirmButton, Submit } from "@/components/v9/Client";
import { currentAccountOnce, openDraft } from "@/lib/customer";
import { continueStory, stopAndStart } from "@/app/start/actions";
import { SERVICES, serviceOf } from "@/lib/services";
import { db } from "@/lib/db";
import { Icon } from "@/components/v9/Icons";

/**
 * DEC-045 (Tim 2026-12-06): one story being written at a time. [+ 새 이야기] with one still being written
 * lands here: go on with it, or put it aside (kept, not deleted) and start a new one. Paid stories don't count.
 */
async function NewInner() {
  const a = await currentAccountOnce();
  if (!a) redirect("/start");
  const draft = await openDraft(a.id);
  // Tim 2026-12-11: say which story it is — the service and how it begins
  const first = draft ? await db.telling.findFirst({ where: { projectId: draft.id, part: "story", excluded: false }, orderBy: { createdAt: "asc" } }) : null;
  const svc = draft ? serviceOf(draft.service) : null;
  return (
    <Shell who="새 이야기" back="/my">
      {draft ? (
        <>
          <h1>쓰던 이야기가 있어요</h1>
          <p className="k-lead">‘{draft.topic ?? "새 이야기"}’{svc && <span className="k-mute"> · {svc.name}</span>}</p>
          {first && <p className="k-quote">{first.kind === "voice" ? (first.text ? `“${first.text.slice(0, 60)}${first.text.length > 60 ? "…" : ""}”` : "🎤 녹음해 두신 말씀이 있어요") : `“${(first.text ?? "").slice(0, 60)}${(first.text ?? "").length > 60 ? "…" : ""}”`}</p>}
          <p className="k-mute">결제 전 이야기는 한 번에 하나씩 해요.</p>
          <form action={continueStory.bind(null, draft.id)} style={{ marginTop: 18 }}>
            <Submit>이어서 하기</Submit>
          </form>
          <div style={{ marginTop: 12 }}>
            <ConfirmButton
              className="k-btn k-white"
              label="그만두고 새로 시작"
              title="쓰던 이야기를 그만둘까요?"
              body="그만둔 이야기는 영상 리스트에 남아요."
              yes="네, 새로 시작할게요"
              no="아니요"
              action={stopAndStart.bind(null, draft.id)}
            />
          </div>
        </>
      ) : (
        <>
          <h1>어떤 영상을 만들까요?</h1>
          {/* Tim 2026-12-11: the same three services as the main page; the steps follow the one picked */}
          {SERVICES.map((s) => (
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

export default function NewStory() {
  return (
    <Suspense fallback={<Opening />}>
      <NewInner />
    </Suspense>
  );
}
