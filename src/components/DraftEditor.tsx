import { db } from "@/lib/db";
import { reopenCollecting, saveDraftParagraph, sendDraftToCustomer, writeDraft } from "@/app/admin/actions";
import type { CheckResult } from "@/lib/draft";

const STATUS: Record<string, string> = {
  generating: "AI가 쓰는 중",
  tim_review: "Tim 확인 대기 — 고객은 아직 못 봄",
  customer_review: "고객이 읽는 중",
  revising: "고객 의견으로 고치는 중",
  approved: "고객 승인 (고정됨)",
  failed: "쓰기 실패",
};
const KIND: Record<string, string> = { wording: "문장 수정", new_story: "새 이야기", direction: "방향 바꾸기" };
const CSTATUS: Record<string, string> = { new: "아직 안 보냄", applied: "AI가 고침", to_tim: "Tim 결정 필요", done: "처리함" };

const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

/** Admin: stage 5–6 draft. Sources and check results are shown only here. */
export default async function DraftEditor({ projectId, stage, status }: { projectId: string; stage: number; status: string }) {
  const draft = await db.draft.findFirst({
    where: { projectId },
    orderBy: { version: "desc" },
    include: { paragraphs: { orderBy: { order: "asc" } }, comments: { orderBy: { createdAt: "asc" } } },
  });
  if (stage < 4 && !draft) return null;
  const [tellings, followUps, project, allComments] = await Promise.all([
    db.telling.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    db.followUp.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    db.project.findUniqueOrThrow({ where: { id: projectId } }),
    db.draftComment.findMany({ where: { draft: { projectId } }, orderBy: { createdAt: "asc" } }),
  ]);
  const label = (id: string) => {
    const t = tellings.findIndex((x) => x.id === id);
    if (t >= 0) return `이야기 ${t + 1}`;
    if (followUps.some((f) => f.id === id)) return "확인 답";
    if (id.startsWith("comment:")) return "고객 의견";
    return "?";
  };
  const checks = (draft?.checks as CheckResult[] | null) ?? [];
  const editable = draft?.status === "tim_review";
  const toTim = allComments.filter((c) => c.status === "to_tim");
  const canWrite = stage >= 4 && !["draft_generating", "revising", "followup", "checking", "approved"].includes(status);

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-lg font-bold">이야기 글 (5단계){draft ? ` v${draft.version}` : ""}</h2>
        {draft && (
          <span className="rounded-full bg-stone-100 px-3 py-1 text-sm font-semibold">{STATUS[draft.status] ?? draft.status}</span>
        )}
        <span className="text-sm text-stone-500">남은 수정 {project.revisionsLeft}번</span>
      </div>

      {!draft && <p className="text-stone-500">4단계 점검이 끝나면 AI가 초안을 씁니다.</p>}

      {checks.length > 0 && (
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          {checks.map((c) => (
            <li key={c.name} className={c.ok ? "text-stone-600" : "font-semibold text-red-700"}>
              {c.ok ? "✓" : "✗"} {c.name} — {c.detail}
            </li>
          ))}
          {draft && draft.attempts > 1 && (
            <li className="text-amber-800">자동 검사 때문에 {draft.attempts}번 써서 나온 초안입니다.</li>
          )}
        </ul>
      )}

      {toTim.length > 0 && (
        <div className="space-y-2 rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
          <h3 className="font-bold text-amber-900">고객 의견 중 Tim이 정할 것 {toTim.length}개</h3>
          <ul className="list-disc pl-5">
            {toTim.map((c) => (
              <li key={c.id}>
                <b>{c.kind ? KIND[c.kind] : "분류 안 됨"}</b> · {c.text}
              </li>
            ))}
          </ul>
          <p className="text-sm text-amber-900">
            문장은 아래에서 직접 고쳐 보내거나, 새 이야기가 필요하면 “3단계로 돌려보내기”, 다시 쓰게 하려면 지시를 적어 “AI로 다시
            쓰기”.
          </p>
          <form action={reopenCollecting.bind(null, projectId)}>
            <button className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold ring-1 ring-stone-300">
              3단계로 돌려보내기 (이야기 더 듣기)
            </button>
          </form>
        </div>
      )}

      {draft && draft.paragraphs.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-xl font-bold">{draft.title}</h3>
          {draft.paragraphs.map((p) => {
            const comments = draft.comments.filter((c) => c.paragraphId === p.id);
            return (
              <div key={p.id} className={`rounded-xl p-3 ring-1 ring-stone-200 ${p.changed ? "bg-yellow-50" : ""}`}>
                {p.heading && <p className="mb-1 font-bold text-teal-800">{p.heading}</p>}
                {editable ? (
                  <form action={saveDraftParagraph.bind(null, projectId, p.id)} className="space-y-1">
                    <textarea name="text" defaultValue={p.text} rows={Math.min(10, Math.ceil(p.text.length / 70) + 1)} className="field" aria-label="문단" />
                    <button className="rounded-lg bg-stone-100 px-3 py-1 text-sm font-semibold ring-1 ring-stone-300">문단 저장</button>
                  </form>
                ) : (
                  <p className="whitespace-pre-wrap">{p.text}</p>
                )}
                <p className="mt-1 text-xs text-stone-500">
                  근거: {arr(p.sources).map(label).join(", ") || "없음"}
                  {arr(p.showingIds).length > 0 && ` · 사진 ${arr(p.showingIds).length}장`}
                  {p.changed && " · 지난 버전에서 바뀜"}
                  {p.editedByTim && " · Tim이 고침"}
                </p>
                {comments.map((c) => (
                  <p key={c.id} className="mt-1 text-sm text-amber-900">
                    고객: {c.text} <span className="text-stone-500">({c.kind ? KIND[c.kind] : "분류 전"} · {CSTATUS[c.status] ?? c.status})</span>
                  </p>
                ))}
              </div>
            );
          })}
          {draft.comments
            .filter((c) => !c.paragraphId)
            .map((c) => (
              <p key={c.id} className="text-sm text-amber-900">
                고객(전체): {c.text} <span className="text-stone-500">({c.kind ? KIND[c.kind] : "분류 전"} · {CSTATUS[c.status] ?? c.status})</span>
              </p>
            ))}
        </div>
      )}

      <div className="flex flex-wrap items-start gap-4">
        {editable && (
          <form action={sendDraftToCustomer.bind(null, projectId)}>
            <button className="rounded-xl bg-teal-700 px-4 py-2 font-bold text-white">고객에게 보내기</button>
          </form>
        )}
        {canWrite && (
          <form action={writeDraft.bind(null, projectId)} className="flex min-w-72 flex-1 flex-col gap-2">
            <input name="timNote" className="field" placeholder="AI에게 줄 지시 (선택, 예: 더 짧게)" aria-label="AI에게 줄 지시" />
            <button className="self-start rounded-xl bg-stone-100 px-4 py-2 font-semibold ring-1 ring-stone-300">
              {draft ? "AI로 다시 쓰기 (새 버전)" : "지금 초안 쓰기"}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
