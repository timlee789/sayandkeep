import { collectProgress, exportRoot } from "@/lib/collect";
import { CHOICE_LABEL, type Choice } from "@/lib/scenePlan";
import { exportProjectPackage, rejectAsset, uploadSceneAssetAdmin } from "@/app/admin/actions";
import ExportBox from "./ExportBox";

const PART: Record<string, string> = {
  done: "✓ 준비됨",
  review: "고객 확인 기다림",
  redo: "다시 만들어 달라고 함",
  waiting_customer: "고객(가족) 차례",
  waiting_tim: "Tim 차례",
  none: "—",
};
const SRC: Record<string, string> = { customer: "고객", helper: "가족", tim: "Tim", ai: "AI" };

/** Admin: stage 8 checklist — upload AI pictures/narration, turn down a file, export the package. */
export default async function AssetBoard({ projectId }: { projectId: string }) {
  const p = await collectProgress(projectId);
  if (!p || p.project.stage < 8) return null;
  const { rows, done, total, project } = p;

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-lg font-bold">자료 모으기 (8단계)</h2>
        <span className="rounded-full bg-stone-100 px-3 py-1 text-sm font-semibold">
          {done} / {total} 장면 준비 {p.allDone ? "· 제작 준비 완료" : ""}
        </span>
      </div>
      <ol className="space-y-3">
        {rows.map((r, i) => {
          const s = r.scene;
          const tim = r.visual === "waiting_tim" || r.visual === "redo" || r.narration === "waiting_tim";
          return (
            <li key={s.id} className={`rounded-xl p-3 ring-1 ${tim ? "ring-amber-300" : "ring-stone-200"}`}>
              <p className="text-sm font-bold">
                장면 {i + 1} · {CHOICE_LABEL[s.choice as Choice] ?? s.choice} · 그림: {PART[r.visual]} · 목소리: {PART[r.narration]}
              </p>
              <p className="text-sm text-stone-600">{s.visual}</p>
              {r.visual === "redo" && r.latestVisual?.note && <p className="text-sm text-amber-900">고객: “{r.latestVisual.note}”</p>}
              {r.redos > 2 && <p className="text-sm font-semibold text-red-700">다시 만들기 {r.redos}번 — Tim이 고객과 직접 정해 주세요</p>}
              <ul className="mt-2 grid gap-2 sm:grid-cols-3">
                {s.assets.map((a) => (
                  <li key={a.id} className="rounded-lg bg-stone-50 p-2 text-xs ring-1 ring-stone-200">
                    {a.mime.startsWith("image/") ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/api/file/asset/${a.id}`} alt="" className="mb-1 rounded" />
                    ) : a.mime.startsWith("video/") ? (
                      <video src={`/api/file/asset/${a.id}`} controls className="mb-1 rounded" />
                    ) : (
                      <audio src={`/api/file/asset/${a.id}`} controls preload="none" className="mb-1 w-full" />
                    )}
                    {a.kind === "narration" ? "목소리" : "그림"} · {SRC[a.source] ?? a.source}
                    {a.tool ? ` · ${a.tool}` : ""} · {a.status}
                    {a.match !== null && ` · 대본과 ${Math.round(a.match * 100)}%`}
                    {a.transcript && <span className="block text-stone-500">들린 말: {a.transcript}</span>}
                    {a.status !== "rejected" && (
                      <form action={rejectAsset.bind(null, projectId, a.id)}>
                        <button className="mt-1 underline">쓰지 않기</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
              {(s.choice !== "title_card" || r.narrationBy === "tim") && (
                <form action={uploadSceneAssetAdmin.bind(null, projectId, s.id)} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  <select name="kind" defaultValue={r.narration === "waiting_tim" && r.visual !== "waiting_tim" ? "narration" : "visual"} className="rounded border p-1">
                    <option value="visual">그림·영상</option>
                    <option value="narration">목소리</option>
                  </select>
                  <select name="tool" defaultValue={s.choice?.startsWith("ai") ? "ComfyUI" : "Camera"} className="rounded border p-1">
                    {["ComfyUI", "Atlas", "Typecast", "Camera"].map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                  <input type="file" name="file" accept="image/*,video/*,audio/*" required className="text-xs" />
                  <button className="rounded-lg bg-stone-100 px-3 py-1 font-semibold ring-1 ring-stone-300">올리기</button>
                </form>
              )}
              {s.aiPrompt && (s.choice === "ai_image" || s.choice === "ai_video") && (
                <details className="mt-1 text-xs">
                  <summary className="cursor-pointer text-stone-500">AI 프롬프트</summary>
                  <pre className="whitespace-pre-wrap">{s.aiPrompt}</pre>
                </details>
              )}
            </li>
          );
        })}
      </ol>
      <div className="rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
        <h3 className="mb-2 font-bold">제작 꾸러미</h3>
        {project.exportedTo && <p className="mb-2 break-all text-sm">마지막으로 내보낸 곳: {project.exportedTo}</p>}
        {!p.allDone && <p className="mb-2 text-sm text-amber-800">아직 모이지 않은 장면이 있습니다. 지금 내보내면 있는 것만 들어갑니다.</p>}
        <ExportBox action={exportProjectPackage.bind(null, projectId)} defaultName={`${project.code}_Story`} root={exportRoot()} />
      </div>
    </section>
  );
}
