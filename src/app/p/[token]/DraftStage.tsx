import { db } from "@/lib/db";
import ReadAloud from "@/components/ReadAloud";
import { Waiting } from "./PlanStages";
import { addDraftComment, approveDraft, removeDraftComment, sendDraftComments, sendFeedback } from "./actions";

const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

/** Stage 5–6 for the customer: wait, read and comment, or see the approved text. */
export async function DraftStage({ token, projectId, status }: { token: string; projectId: string; status: string }) {
  if (status !== "draft_customer_review" && status !== "approved") {
    const commented = await db.draftComment.count({ where: { draft: { projectId } } });
    const fixing = status === "revising" || status === "revision_tim" || (status === "draft_tim_review" && commented > 0);
    const body = fixing
      ? "말씀해 주신 곳을 고치고 있어요. 다 되면 다시 읽어 보실 수 있게 연락드릴게요."
      : "들려주신 이야기로 초안을 쓰고 있어요. 다 되면 읽어 보실 수 있게 연락드릴게요.";
    return <Waiting title={fixing ? "고치고 있어요" : "이제 글로 엮을 차례예요"} body={body} />;
  }
  const draft = await db.draft.findFirst({
    where: { projectId, status: status === "approved" ? "approved" : "customer_review" },
    orderBy: { version: "desc" },
    include: { paragraphs: { orderBy: { order: "asc" } }, comments: { where: { status: "new" }, orderBy: { createdAt: "asc" } } },
  });
  if (!draft) return <Waiting title="잠시만요" body="초안을 다시 확인하고 있어요." />;
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const approved = draft.status === "approved";
  const changed = draft.paragraphs.some((p) => p.changed);
  const general = draft.comments.filter((c) => !c.paragraphId);
  const intro = approved
    ? "승인해 주셔서 고맙습니다. 이 글을 바탕으로 영상이나 책을 만들겠습니다."
    : changed
      ? "말씀하신 곳을 고쳤어요. 고친 곳은 노란색으로 표시했어요. 천천히 읽어 보시고, 괜찮으시면 맨 아래 ‘이대로 좋아요’를 눌러 주세요."
      : "들려주신 이야기로 초안을 썼어요. 천천히 읽어 보시고, 고칠 곳이 있으면 그 문단 아래 ‘여기 고칠 곳이 있어요’를 눌러 주세요.";

  return (
    <div className="space-y-5">
      <div className="card bg-teal-50 ring-teal-100">
        <p className="text-xl">{intro}</p>
        <ReadAloud text={intro} />
      </div>

      <article className="card space-y-5">
        <h1 className="text-3xl font-bold leading-snug">{draft.title}</h1>
        {draft.paragraphs.map((p) => {
          const mine = draft.comments.filter((c) => c.paragraphId === p.id);
          return (
            <section key={p.id} className="space-y-2">
              {p.heading && <h2 className="pt-2 text-2xl font-bold text-teal-800">{p.heading}</h2>}
              {arr(p.showingIds).map((sid) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={sid} src={`/api/file/showing/${sid}?t=${token}`} alt="함께 넣을 사진" className="max-h-72 w-full rounded-xl object-contain" />
              ))}
              <p className={`text-xl leading-relaxed ${p.changed && !approved ? "rounded-xl bg-yellow-100 p-2" : ""}`}>{p.text}</p>
              <ReadAloud text={p.text} />
              {!approved && (
                <>
                  {mine.map((c) => (
                    <div key={c.id} className="flex items-start justify-between gap-2 rounded-xl bg-amber-50 p-3 text-lg ring-1 ring-amber-200">
                      <span>고칠 곳: {c.text}</span>
                      <form action={removeDraftComment.bind(null, token, c.id)}>
                        <button className="shrink-0 text-base font-semibold text-stone-600 underline">지우기</button>
                      </form>
                    </div>
                  ))}
                  <details>
                    <summary className="cursor-pointer py-2 text-lg font-semibold text-teal-800">여기 고칠 곳이 있어요</summary>
                    <form action={addDraftComment.bind(null, token, p.id)} className="space-y-2">
                      <textarea
                        name="text"
                        rows={2}
                        required
                        aria-label="고칠 곳"
                        className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none"
                        placeholder="어떻게 고치면 좋을지 편하게 적어 주세요"
                      />
                      <button className="btn-secondary w-full">남기기</button>
                    </form>
                  </details>
                </>
              )}
            </section>
          );
        })}
      </article>

      {approved && <FeedbackBox token={token} projectId={projectId} />}

      {!approved && (
        <section className="card space-y-4">
          {general.map((c) => (
            <div key={c.id} className="flex items-start justify-between gap-2 rounded-xl bg-amber-50 p-3 text-lg ring-1 ring-amber-200">
              <span>전체에 대해: {c.text}</span>
              <form action={removeDraftComment.bind(null, token, c.id)}>
                <button className="shrink-0 text-base font-semibold text-stone-600 underline">지우기</button>
              </form>
            </div>
          ))}
          <details>
            <summary className="cursor-pointer text-lg font-semibold text-teal-800">전체에 대해 말씀하실 것이 있어요</summary>
            <form action={addDraftComment.bind(null, token, null)} className="mt-2 space-y-2">
              <textarea
                name="text"
                rows={3}
                required
                aria-label="전체에 대한 의견"
                className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none"
                placeholder="넣고 싶은 이야기, 바꾸고 싶은 방향 등"
              />
              <button className="btn-secondary w-full">남기기</button>
            </form>
          </details>

          {draft.comments.length > 0 ? (
            <form action={sendDraftComments.bind(null, token)} className="space-y-2">
              <button className="btn-primary w-full">고칠 곳 {draft.comments.length}개 보내기</button>
              <p className="text-lg text-stone-600">
                {project.revisionsLeft > 0
                  ? `고쳐 드리는 것은 ${project.revisionsLeft}번 더 할 수 있어요.`
                  : "고칠 곳은 담당자가 직접 살펴보고 연락드릴게요."}
              </p>
            </form>
          ) : (
            <details>
              <summary className="btn-primary w-full cursor-pointer list-none text-center">이대로 좋아요</summary>
              <form action={approveDraft.bind(null, token)} className="mt-3 space-y-2">
                <p className="text-xl">승인하시면 이 글로 영상이나 책을 만들기 시작합니다. 승인한 뒤에는 글을 바꿀 수 없어요.</p>
                <button className="btn-primary w-full">네, 승인합니다</button>
              </form>
            </details>
          )}
        </section>
      )}
    </div>
  );
}

/** Shown once after approval. Every answer is optional. */
export async function FeedbackBox({ token, projectId }: { token: string; projectId: string }) {
  const given = await db.feedback.count({ where: { projectId } });
  if (given) {
    return <p className="card text-center text-xl">말씀해 주셔서 고맙습니다.</p>;
  }
  const ask = "마지막으로, 해 보시니 어떠셨어요? 아무거나 하나만 눌러 주셔도 됩니다.";
  return (
    <section className="card space-y-4">
      <p className="text-xl font-semibold">{ask}</p>
      <ReadAloud text={ask} />
      <form action={sendFeedback.bind(null, token)} className="space-y-3">
        <div className="grid grid-cols-3 gap-2">
          {[
            [3, "쉬웠어요"],
            [2, "보통이에요"],
            [1, "어려웠어요"],
          ].map(([v, label]) => (
            <label key={v} className="cursor-pointer">
              <input type="radio" name="ease" value={v} className="peer sr-only" />
              <span className="block rounded-2xl bg-white p-3 text-center text-lg font-semibold ring-1 ring-stone-300 peer-checked:bg-teal-700 peer-checked:text-white">
                {label}
              </span>
            </label>
          ))}
        </div>
        <textarea
          name="hardest"
          rows={2}
          aria-label="어려웠던 것"
          className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none"
          placeholder="어렵거나 헷갈렸던 곳이 있었나요? (안 적으셔도 돼요)"
        />
        <textarea
          name="note"
          rows={2}
          aria-label="하고 싶은 말"
          className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none"
          placeholder="하고 싶은 말씀 (안 적으셔도 돼요)"
        />
        <button className="btn-primary w-full">보내기</button>
      </form>
    </section>
  );
}
