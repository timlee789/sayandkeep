import { db } from "@/lib/db";
import ReadAloud from "@/components/ReadAloud";
import { METHOD_LABEL, type Method } from "@/lib/scenario";
import { Waiting } from "./PlanStages";
import { addSceneComment, approveScenario, removeSceneComment, sendSceneComments } from "./actions";

const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);
const mmss = (sec: number) => (sec < 60 ? `${sec}초` : `${Math.floor(sec / 60)}분${sec % 60 ? ` ${sec % 60}초` : ""}`);

/** Stage 6 for the customer: the video told as scene cards — read, listen, comment, approve. */
export async function ScenarioStage({ token, projectId, status }: { token: string; projectId: string; status: string }) {
  if (status === "scenario_approved") {
    return (
      <Waiting
        title="영상 시나리오가 정해졌어요"
        body="다음에는 장면마다 무엇으로 보여 드릴지 함께 정할게요. 보여 주신 사진을 쓸지, 새로 찍을지, 그림으로 만들지요. 준비되면 연락드릴게요."
      />
    );
  }
  if (status !== "scenario_customer_review") {
    const commented = await db.scenarioComment.count({ where: { scenario: { projectId } } });
    const fixing = status === "scenario_revising" || status === "scenario_revision_tim" || (status === "scenario_tim_review" && commented > 0);
    return (
      <Waiting
        title={fixing ? "고치고 있어요" : "이야기를 영상으로 옮기고 있어요"}
        body={
          fixing
            ? "말씀해 주신 곳을 고치고 있어요. 다 되면 다시 보실 수 있게 연락드릴게요."
            : "확정해 주신 이야기로 영상의 장면을 짜고 있어요. 다 되면 연락드릴게요."
        }
      />
    );
  }

  const sc = await db.scenario.findFirst({
    where: { projectId, status: "customer_review" },
    orderBy: { version: "desc" },
    include: { scenes: { orderBy: { order: "asc" } }, comments: { where: { status: "new" }, orderBy: { createdAt: "asc" } } },
  });
  if (!sc) return <Waiting title="잠시만요" body="시나리오를 다시 확인하고 있어요." />;
  const total = sc.scenes.reduce((n, s) => n + s.durationSec, 0);
  const changed = sc.scenes.some((s) => s.changed);
  const intro = changed
    ? "말씀하신 장면을 고쳤어요. 고친 장면은 노란색으로 표시했어요. 괜찮으시면 맨 아래 ‘이대로 좋아요’를 눌러 주세요."
    : `확정해 주신 이야기를 영상으로 이렇게 보여 드리려고 해요. 모두 ${sc.scenes.length}장면, ${mmss(total)}쯤이에요. 장면마다 무엇이 보이고 무슨 말이 들리는지 읽어 보세요.`;
  const general = sc.comments.filter((c) => !c.sceneId);
  const used = await db.event.count({ where: { projectId, type: "scenario_revision_sent" } });

  return (
    <div className="space-y-5">
      <div className="card bg-teal-50 ring-teal-100">
        <p className="text-xl">{intro}</p>
        <ReadAloud text={intro} />
        <p className="mt-2 text-lg text-stone-600">
          장면마다 사진을 쓸지, 새로 찍을지, 그림으로 만들지는 다음 단계에서 함께 정해요.
        </p>
      </div>

      <ol className="space-y-4">
        {sc.scenes.map((s, i) => {
          const mine = sc.comments.filter((c) => c.sceneId === s.id);
          const heard =
            s.sound === "original"
              ? `어르신의 실제 목소리: “${s.originalQuote}”`
              : s.sound === "music"
                ? "음악만 흘러요"
                : `“${s.narration}”`;
          return (
            <li key={s.id} className={`card space-y-3 ${s.changed ? "ring-2 ring-yellow-300" : ""}`}>
              <div className="flex items-baseline justify-between">
                <p className="text-lg font-bold text-teal-800">장면 {i + 1}</p>
                <p className="text-base text-stone-500">{s.durationSec}초쯤</p>
              </div>
              <div>
                <p className="text-base font-semibold text-stone-500">보이는 것</p>
                <p className="text-xl">{s.visual}</p>
                {arr(s.showingIds).map((sid) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={sid} src={`/api/file/showing/${sid}?t=${token}`} alt="보여 주신 사진" className="mt-2 max-h-56 w-full rounded-xl object-contain" />
                ))}
                <p className="mt-1 text-base text-stone-500">보여 줄 방법(제안): {METHOD_LABEL[s.method as Method] ?? s.method}</p>
              </div>
              <div>
                <p className="text-base font-semibold text-stone-500">들리는 말</p>
                <p className={`text-xl leading-relaxed ${s.changed ? "rounded-xl bg-yellow-100 p-2" : ""}`}>{heard}</p>
                {s.sound !== "music" && <ReadAloud text={s.sound === "original" ? (s.originalQuote ?? "") : s.narration} />}
              </div>
              {mine.map((c) => (
                <div key={c.id} className="flex items-start justify-between gap-2 rounded-xl bg-amber-50 p-3 text-lg ring-1 ring-amber-200">
                  <span>고칠 곳: {c.text}</span>
                  <form action={removeSceneComment.bind(null, token, c.id)}>
                    <button className="shrink-0 text-base font-semibold text-stone-600 underline">지우기</button>
                  </form>
                </div>
              ))}
              <details>
                <summary className="cursor-pointer py-1 text-lg font-semibold text-teal-800">이 장면에 고칠 곳이 있어요</summary>
                <form action={addSceneComment.bind(null, token, s.id)} className="mt-2 space-y-2">
                  <textarea
                    name="text"
                    rows={2}
                    required
                    aria-label="고칠 곳"
                    className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none"
                    placeholder="예: 이 장면에는 가게 간판이 보였으면 해요"
                  />
                  <button className="btn-secondary w-full">남기기</button>
                </form>
              </details>
            </li>
          );
        })}
      </ol>

      <section className="card space-y-4">
        {general.map((c) => (
          <div key={c.id} className="flex items-start justify-between gap-2 rounded-xl bg-amber-50 p-3 text-lg ring-1 ring-amber-200">
            <span>전체에 대해: {c.text}</span>
            <form action={removeSceneComment.bind(null, token, c.id)}>
              <button className="shrink-0 text-base font-semibold text-stone-600 underline">지우기</button>
            </form>
          </div>
        ))}
        <details>
          <summary className="cursor-pointer text-lg font-semibold text-teal-800">영상 전체에 대해 말씀하실 것이 있어요</summary>
          <form action={addSceneComment.bind(null, token, null)} className="mt-2 space-y-2">
            <textarea
              name="text"
              rows={3}
              required
              aria-label="전체에 대한 의견"
              className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none"
              placeholder="순서, 길이, 분위기 등"
            />
            <button className="btn-secondary w-full">남기기</button>
          </form>
        </details>

        {sc.comments.length > 0 ? (
          <form action={sendSceneComments.bind(null, token)} className="space-y-2">
            <button className="btn-primary w-full">고칠 곳 {sc.comments.length}개 보내기</button>
            <p className="text-lg text-stone-600">
              {used < 2 ? `고쳐 드리는 것은 ${2 - used}번 더 할 수 있어요.` : "고칠 곳은 담당자가 직접 살펴보고 연락드릴게요."}
            </p>
          </form>
        ) : (
          <details>
            <summary className="btn-primary w-full cursor-pointer list-none text-center">이대로 좋아요</summary>
            <form action={approveScenario.bind(null, token)} className="mt-3 space-y-2">
              <p className="text-xl">이 시나리오로 정하시면, 다음에는 장면마다 무엇으로 보여 드릴지 함께 정해요.</p>
              <button className="btn-primary w-full">네, 이대로 정할게요</button>
            </form>
          </details>
        )}
      </section>
    </div>
  );
}
