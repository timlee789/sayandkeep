import { db } from "@/lib/db";
import { markPaidAndCollect, redoScenePrep, reopenScenePlan, saveScenePlan } from "@/app/admin/actions";
import { CHOICE_LABEL, CHOICES, VOICE_LABEL, type Choice } from "@/lib/scenePlan";
import { statusLabel } from "@/lib/status";

const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);
const when = (d: Date) =>
  d.toLocaleString("ko-KR", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "short" });

/** Admin: stage 7 scene plan — the customer's choices, shooting guides, AI prompts, payment. */
export default async function ScenePlanEditor({ projectId }: { projectId: string }) {
  const [project, sc] = await Promise.all([
    db.project.findUniqueOrThrow({ where: { id: projectId } }),
    db.scenario.findFirst({
      where: { projectId, status: "approved" },
      orderBy: { version: "desc" },
      include: { scenes: { orderBy: { order: "asc" } } },
    }),
  ]);
  if (!sc || project.stage < 7) return null;
  const counts = CHOICES.map((c) => [c, sc.scenes.filter((s) => s.choice === c).length] as const).filter(([, n]) => n);
  const waitingTim = project.status === "scene_plan_tim";

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-lg font-bold">장면 계획 (7단계)</h2>
        <span className="rounded-full bg-stone-100 px-3 py-1 text-sm font-semibold">
          {waitingTim ? "고객이 정함 — Tim 확인·결제 대기" : project.status === "scene_planning" ? "고객이 고르는 중" : statusLabel(project.status)}
        </span>
      </div>
      <p className="text-sm text-stone-600">
        내레이션: {project.narrationVoice ? VOICE_LABEL[project.narrationVoice] : "아직"} · AI 참고 사진 동의:{" "}
        {project.aiRefConsent === null ? "아직" : project.aiRefConsent ? "써도 됨" : "쓰지 않음"} ·{" "}
        {counts.map(([c, n]) => `${CHOICE_LABEL[c as Choice]} ${n}`).join(" · ")}
        {project.paidAt && ` · 결제 표시 ${when(project.paidAt)}`}
      </p>

      <ol className="space-y-3">
        {sc.scenes.map((s, i) => (
          <li key={s.id} className="rounded-xl p-3 ring-1 ring-stone-200">
            <p className="text-sm font-bold">
              장면 {i + 1} · {s.durationSec}초 · {s.visual}
            </p>
            {s.depictsPerson && <p className="text-xs text-amber-800">실제 인물: {s.personNote ?? "있음"} — 얼굴이 보이지 않게</p>}
            <form action={saveScenePlan.bind(null, projectId, s.id)} className="mt-2 grid gap-2">
              <label>
                <span className="text-xs text-stone-500">방법</span>
                <select name="choice" defaultValue={s.choice ?? ""} className="field">
                  {CHOICES.map((c) => (
                    <option key={c} value={c}>
                      {CHOICE_LABEL[c]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="text-xs text-stone-500">촬영 안내 (고객에게 보임)</span>
                <textarea name="shotGuide" defaultValue={s.shotGuide ?? ""} rows={2} className="field" />
              </label>
              <label>
                <span className="text-xs text-stone-500">AI 프롬프트 초안 (ComfyUI·Atlas에 붙여 넣기)</span>
                <textarea name="aiPrompt" defaultValue={s.aiPrompt ?? ""} rows={4} className="field font-mono text-xs" />
              </label>
              {arr(s.choiceShowingIds).length > 0 && (
                <p className="text-xs text-stone-500">고객 자료 {arr(s.choiceShowingIds).length}개 연결</p>
              )}
              <button className="justify-self-start rounded-lg bg-stone-100 px-3 py-1 text-sm font-semibold ring-1 ring-stone-300">
                장면 저장
              </button>
            </form>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-start gap-4">
        {waitingTim && (
          <>
            <form action={markPaidAndCollect.bind(null, projectId)}>
              <button className="rounded-xl bg-teal-700 px-4 py-2 font-bold text-white">결제 받음 표시 · 자료 모으기 시작</button>
            </form>
            <form action={reopenScenePlan.bind(null, projectId)}>
              <button className="rounded-xl bg-stone-100 px-4 py-2 font-semibold ring-1 ring-stone-300">고객에게 다시 고르게 하기</button>
            </form>
          </>
        )}
        <form action={redoScenePrep.bind(null, projectId)} className="flex min-w-72 flex-1 flex-col gap-2">
          <input name="aiStyle" defaultValue={project.aiStyle} className="field" aria-label="AI 그림체" />
          <button className="self-start rounded-xl bg-stone-100 px-4 py-2 font-semibold ring-1 ring-stone-300">
            그림체로 안내·프롬프트 다시 쓰기
          </button>
        </form>
      </div>
      <p className="text-xs text-stone-500">
        결제는 아직 사이트에서 받지 않습니다. 따로 받은 뒤 “결제 받음 표시”를 누르면 8단계(자료 모으기)로 넘어갑니다 (DEC-007).
      </p>
    </section>
  );
}
