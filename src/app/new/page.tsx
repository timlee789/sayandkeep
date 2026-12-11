import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Opening, Shell } from "@/components/v9/Shell";
import { ConfirmButton, Submit } from "@/components/v9/Client";
import { currentAccount, openDraft } from "@/lib/customer";
import { continueStory, newClips, newStory, stopAndStart } from "@/app/start/actions";

/**
 * DEC-045 (Tim 2026-12-06): one story being written at a time. [+ 새 이야기] with one still being written
 * lands here: go on with it, or put it aside (kept, not deleted) and start a new one. Paid stories don't count.
 */
async function NewInner() {
  const a = await currentAccount();
  if (!a) redirect("/start");
  const draft = await openDraft(a.id);
  return (
    <Shell who="새 이야기" back="/my">
      {draft ? (
        <>
          <h1>쓰던 이야기가 있어요</h1>
          <p className="k-lead">‘{draft.topic ?? "새 이야기"}’</p>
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
          <h1>새 이야기</h1>
          <form action={newStory} style={{ marginTop: 18 }}>
            <Submit>시작하기</Submit>
          </form>
          {/* DEC-050 ③ 영상 편집 */}
          <form action={newClips} style={{ marginTop: 12 }}>
            <Submit className="k-btn k-white">찍어 둔 영상 편집하기</Submit>
          </form>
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
