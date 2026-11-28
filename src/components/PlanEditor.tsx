import { db } from "@/lib/db";
import { currentPlan } from "@/lib/plan";
import { regeneratePlan, savePlan, sendPlanToCustomer } from "@/app/admin/actions";

const STATUS: Record<string, string> = {
  generating: "AI가 만드는 중",
  tim_review: "Tim 확인 대기 — 고객은 아직 못 봄",
  customer_review: "고객이 보는 중",
  confirmed: "고객이 확정함",
};

const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

/** Admin: the plan for one project (stage 2). */
export default async function PlanEditor({ projectId }: { projectId: string }) {
  const plan = await currentPlan(projectId);
  const versions = await db.plan.count({ where: { projectId } });
  if (!plan) {
    return (
      <section className="card">
        <h2 className="text-lg font-bold">기획서 (2단계)</h2>
        <p className="text-stone-500">고객이 1단계 요약을 확인하면 AI가 기획서를 만듭니다.</p>
        <form action={regeneratePlan.bind(null, projectId)} className="mt-3">
          <button className="rounded-xl bg-stone-100 px-4 py-2 font-semibold ring-1 ring-stone-300">
            지금 기획서 만들기
          </button>
        </form>
      </section>
    );
  }
  const tellings = await db.telling.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } });
  const refOf = new Map(tellings.map((t, i) => [t.id, `이야기 ${i + 1}`]));
  const editable = plan.status === "tim_review" || plan.status === "customer_review";

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-lg font-bold">기획서 v{plan.version}</h2>
        <span className="rounded-full bg-stone-100 px-3 py-1 text-sm font-semibold">
          {STATUS[plan.status] ?? plan.status}
        </span>
        {plan.createdBy === "fallback" && (
          <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-900">
            AI 없이 기본으로 만든 초안 — 직접 다듬어 주세요
          </span>
        )}
        {versions > 1 && <span className="text-sm text-stone-500">지금까지 {versions}개 버전</span>}
      </div>
      {plan.changeRequest && (
        <p className="rounded-xl bg-teal-50 p-3 ring-1 ring-teal-200">
          <b>고객이 바꿔 달라고 한 것:</b> {plan.changeRequest}
        </p>
      )}

      {plan.status === "generating" ? (
        <p className="text-stone-500">만드는 중입니다. 잠시 뒤 새로 고침해 주세요.</p>
      ) : (
        <form action={savePlan.bind(null, plan.id)} className="space-y-4">
          <label className="block">
            <span className="font-semibold">제목 후보</span>
            <span className="ml-2 text-stone-500">한 줄에 하나. 고객이 이 중에서 고릅니다.</span>
            <textarea name="titles" defaultValue={arr(plan.titles).join("\n")} rows={3} className="field mt-1" disabled={!editable} />
          </label>
          <label className="block">
            <span className="font-semibold">한 문장 소개</span>
            <input name="oneLine" defaultValue={plan.oneLine} className="field mt-1" disabled={!editable} />
          </label>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block">
              <span className="font-semibold">누구에게</span>
              <input name="audience" defaultValue={plan.audience} className="field mt-1" disabled={!editable} />
            </label>
            <label className="block">
              <span className="font-semibold">어떤 모습으로</span>
              <input name="form" defaultValue={plan.form} className="field mt-1" disabled={!editable} />
            </label>
          </div>

          <div className="space-y-3">
            <p className="font-semibold">이야기 묶음</p>
            {plan.items.map((item) => {
              const p = `item_${item.id}_`;
              return (
                <fieldset
                  key={item.id}
                  className={`rounded-xl p-3 ring-1 ${item.excluded ? "bg-stone-100 ring-stone-200 opacity-70" : "bg-stone-50 ring-stone-200"}`}
                  disabled={!editable}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-1 text-sm">
                      순서
                      <input name={p + "order"} type="number" defaultValue={item.order} className="field w-16 p-1.5" />
                    </label>
                    <input name={p + "title"} defaultValue={item.title} className="field flex-1 font-semibold" aria-label="묶음 제목" />
                    <label className="flex items-center gap-1 text-sm">
                      <input type="checkbox" name={p + "excluded"} defaultChecked={item.excluded} className="h-4 w-4" />
                      빼기
                    </label>
                  </div>
                  <textarea name={p + "summary"} defaultValue={item.summary} rows={2} className="field mt-2" aria-label="담을 내용" />
                  <div className="mt-2 grid gap-2 md:grid-cols-2">
                    <label className="block text-sm">
                      <span className="font-semibold">더 들으면 좋을 것</span> (한 줄에 하나, 물음표 없이)
                      <textarea name={p + "more"} defaultValue={arr(item.moreToHear).join("\n")} rows={2} className="field mt-1" />
                    </label>
                    <label className="block text-sm">
                      <span className="font-semibold">있으면 좋은 자료</span>
                      <textarea name={p + "show"} defaultValue={arr(item.niceToShow).join("\n")} rows={2} className="field mt-1" />
                    </label>
                  </div>
                  <p className="mt-1 text-xs text-stone-500">
                    근거: {arr(item.sourceTellings).map((id) => refOf.get(id) ?? "?").join(", ") || "없음"}
                    {arr(item.sourceShowings).length > 0 && ` · 자료 ${arr(item.sourceShowings).length}개`}
                  </p>
                </fieldset>
              );
            })}
            {editable && (
              <label className="block">
                <span className="text-sm font-semibold">묶음 추가 (제목만 적으면 됩니다)</span>
                <input name="new_title" className="field mt-1" placeholder="비워 두면 추가하지 않습니다" />
              </label>
            )}
          </div>

          {editable && (
            <div className="flex flex-wrap gap-3">
              <button className="rounded-xl bg-stone-100 px-4 py-2.5 font-bold ring-1 ring-stone-300">저장</button>
              {plan.status === "tim_review" && (
                <button
                  formAction={sendPlanToCustomer.bind(null, plan.id)}
                  className="rounded-xl bg-teal-700 px-4 py-2.5 font-bold text-white"
                >
                  고객에게 보내기
                </button>
              )}
            </div>
          )}
          {editable && (
            <p className="text-sm text-stone-500">“고객에게 보내기”는 저장된 내용을 보냅니다. 고친 뒤에는 먼저 저장하세요.</p>
          )}
        </form>
      )}

      {plan.status !== "confirmed" && plan.status !== "generating" && (
        <form action={regeneratePlan.bind(null, projectId)} className="flex flex-wrap gap-2 border-t border-stone-200 pt-4">
          <input name="timNote" className="field flex-1" placeholder="AI에게 다시 만들어 달라고 할 때 지시 (선택)" />
          <button className="rounded-xl bg-stone-100 px-4 py-2 font-semibold ring-1 ring-stone-300">AI로 새 버전 만들기</button>
        </form>
      )}
    </section>
  );
}
