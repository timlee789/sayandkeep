import { db } from "@/lib/db";
import { approveScenarioV4, saveScene, sendScenarioToCustomer, writeScenario } from "@/app/admin/actions";
import type { CheckResult } from "@/lib/draft";
import { METHOD_LABEL, METHODS, SOUND_LABEL, type Method } from "@/lib/scenario";

const STATUS: Record<string, string> = {
  generating: "AI가 만드는 중",
  tim_review: "Tim 확인 대기 — 고객은 아직 못 봄",
  customer_review: "고객이 보는 중",
  revising: "고객 의견으로 고치는 중",
  approved: "고객 확정",
  failed: "만들기 실패",
};
const KIND: Record<string, string> = { wording: "장면 수정", new_story: "새 이야기", direction: "방향 바꾸기" };
const CSTATUS: Record<string, string> = { new: "아직 안 보냄", applied: "AI가 고침", to_tim: "Tim 결정 필요", done: "처리함" };
const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

/** Admin: stage 6 video scenario (scenes, checks, sources). */
const FACE: Record<string, string> = { close: "얼굴 크게", far: "멀리·뒷모습", none: "주인공 없음" };

export default async function ScenarioEditor({ projectId, status, making }: { projectId: string; status: string; making?: string }) {
  const [sc, approvedDraft] = await Promise.all([
    db.scenario.findFirst({
      where: { projectId },
      orderBy: { version: "desc" },
      include: { scenes: { orderBy: { order: "asc" } }, comments: { orderBy: { createdAt: "asc" } } },
    }),
    db.draft.findFirst({
      where: { projectId, status: "approved" },
      orderBy: { version: "desc" },
      include: { paragraphs: { orderBy: { order: "asc" } } },
    }),
  ]);
  if (!sc && !approvedDraft) return null;
  const pLabel = new Map(approvedDraft?.paragraphs.map((p, i) => [p.id, `문단 ${i + 1}`]) ?? []);
  const checks = (sc?.checks as CheckResult[] | null) ?? [];
  const editable = sc?.status === "tim_review";
  const total = sc?.scenes.reduce((n, s) => n + s.durationSec, 0) ?? 0;
  const allComments = sc ? await db.scenarioComment.findMany({ where: { scenario: { projectId } } }) : [];
  const toTim = allComments.filter((c) => c.status === "to_tim");
  const canWrite = Boolean(approvedDraft) && !["scenario_generating", "scenario_revising"].includes(status);

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-lg font-bold">영상 시나리오 (6단계){sc ? ` v${sc.version}` : ""}</h2>
        {sc && <span className="rounded-full bg-stone-100 px-3 py-1 text-sm font-semibold">{STATUS[sc.status] ?? sc.status}</span>}
        {sc && (
          <span className="text-sm text-stone-500">
            {sc.scenes.length}장면 · {total}초 (목표 {sc.targetSec}초)
          </span>
        )}
      </div>
      {!sc && <p className="text-stone-500">이야기 글이 확정되면 영상을 원하는 고객은 자동으로 시나리오를 만듭니다.</p>}

      {checks.length > 0 && (
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          {checks.map((c) => (
            <li key={c.name} className={c.ok ? "text-stone-600" : "font-semibold text-red-700"}>
              {c.ok ? "✓" : "✗"} {c.name} — {c.detail}
            </li>
          ))}
        </ul>
      )}

      {toTim.length > 0 && (
        <div className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
          <h3 className="font-bold text-amber-900">고객 의견 중 Tim이 정할 것 {toTim.length}개</h3>
          <ul className="list-disc pl-5">
            {toTim.map((c) => (
              <li key={c.id}>
                <b>{c.kind ? KIND[c.kind] : "분류 안 됨"}</b> · {c.text}
              </li>
            ))}
          </ul>
          <p className="text-sm text-amber-900">장면을 직접 고쳐 보내거나, 지시를 적어 “AI로 다시 만들기”.</p>
        </div>
      )}

      {sc && sc.scenes.length > 0 && (
        <ol className="space-y-3">
          {sc.scenes.map((s, i) => {
            const comments = sc.comments.filter((c) => c.sceneId === s.id);
            return (
              <li key={s.id} className={`rounded-xl p-3 ring-1 ring-stone-200 ${s.changed ? "bg-yellow-50" : ""}`}>
                <p className="mb-1 text-sm font-bold">
                  장면 {i + 1} · {s.durationSec}초 · {SOUND_LABEL[s.sound] ?? s.sound} · {METHOD_LABEL[s.method as Method] ?? s.method}
                  {making === "v4" && s.face && <span className={s.face === "close" ? " text-teal-800" : " text-stone-500"}> · {FACE[s.face] ?? s.face}</span>}
                </p>
                {editable ? (
                  <form action={saveScene.bind(null, projectId, s.id)} className="grid gap-2 sm:grid-cols-2">
                    <label className="sm:col-span-2">
                      <span className="text-xs text-stone-500">들릴 말 (확정 글의 문장만)</span>
                      <textarea name="narration" defaultValue={s.narration} rows={2} className="field" />
                    </label>
                    <label className="sm:col-span-2">
                      <span className="text-xs text-stone-500">보일 것</span>
                      <textarea name="visual" defaultValue={s.visual} rows={2} className="field" />
                    </label>
                    <label>
                      <span className="text-xs text-stone-500">보여 줄 방법 (제안)</span>
                      <select name="method" defaultValue={s.method} className="field">
                        {METHODS.map((m) => (
                          <option key={m} value={m}>
                            {METHOD_LABEL[m]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {making === "v4" && (
                      <label>
                        <span className="text-xs text-stone-500">주인공 얼굴 (사진으로 얼굴 고치기는 “크게”만)</span>
                        <select name="face" defaultValue={s.face ?? "none"} className="field">
                          {Object.entries(FACE).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label>
                      <span className="text-xs text-stone-500">길이(초)</span>
                      <input name="durationSec" type="number" min={1} defaultValue={s.durationSec} className="field" />
                    </label>
                    <button className="justify-self-start rounded-lg bg-stone-100 px-3 py-1 text-sm font-semibold ring-1 ring-stone-300">
                      장면 저장
                    </button>
                  </form>
                ) : (
                  <>
                    <p>
                      <span className="text-stone-500">보일 것:</span> {s.visual}
                    </p>
                    <p>
                      <span className="text-stone-500">들릴 말:</span>{" "}
                      {s.sound === "original" ? `(실제 목소리) “${s.originalQuote}”` : s.narration || "—"}
                    </p>
                  </>
                )}
                <p className="mt-1 text-xs text-stone-500">
                  근거: {arr(s.paragraphIds).map((id) => pLabel.get(id) ?? "?").join(", ") || "없음"}
                  {arr(s.showingIds).length > 0 && ` · 고객 자료 ${arr(s.showingIds).length}개`}
                  {s.editedByTim && " · Tim이 고침"}
                </p>
                {comments.map((c) => (
                  <p key={c.id} className="mt-1 text-sm text-amber-900">
                    고객: {c.text} <span className="text-stone-500">({c.kind ? KIND[c.kind] : "분류 전"} · {CSTATUS[c.status] ?? c.status})</span>
                  </p>
                ))}
              </li>
            );
          })}
        </ol>
      )}
      {sc?.comments
        .filter((c) => !c.sceneId)
        .map((c) => (
          <p key={c.id} className="text-sm text-amber-900">
            고객(전체): {c.text} <span className="text-stone-500">({c.kind ? KIND[c.kind] : "분류 전"} · {CSTATUS[c.status] ?? c.status})</span>
          </p>
        ))}

      <div className="flex flex-wrap items-start gap-4">
        {editable && making === "v4" && (
          <form action={approveScenarioV4.bind(null, projectId)} className="space-y-1">
            <button className="rounded-xl bg-teal-700 px-4 py-2 font-bold text-white">확인했어요 — 그림 만들기 시작</button>
            <p className="max-w-80 text-xs text-stone-500">v4: 고객에게 보여 주지 않아요(DEC-035). 위의 주인공 카드도 함께 확인하세요.</p>
          </form>
        )}
        {editable && making !== "v4" && (
          <form action={sendScenarioToCustomer.bind(null, projectId)}>
            <button className="rounded-xl bg-teal-700 px-4 py-2 font-bold text-white">고객에게 보내기</button>
          </form>
        )}
        {canWrite && (
          <form action={writeScenario.bind(null, projectId)} className="flex min-w-72 flex-1 flex-col gap-2">
            <input name="timNote" className="field" placeholder="AI에게 줄 지시 (선택, 예: 여는 장면을 가게 간판으로)" aria-label="AI에게 줄 지시" />
            <button className="self-start rounded-xl bg-stone-100 px-4 py-2 font-semibold ring-1 ring-stone-300">
              {sc ? "AI로 다시 만들기 (새 버전)" : "지금 시나리오 만들기"}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
