import { collectProgress } from "@/lib/collect";
import { db } from "@/lib/db";
import { ACTIVE } from "@/lib/aiGen";
import { TIM_REDO } from "@/lib/pictures";
import { agoText } from "@/lib/adminBoard";
import { sendPicturesToCustomerAdmin, timRedoPicture } from "@/app/admin/actions";
import { SendPicturesButton } from "./AdminForms";

/**
 * Tim 2026-12-12: "관리자가 먼저 보고 엉뚱한 것은 재작업을 해서 고객에게 보여주는 것이 가장 안전할 것 같아요."
 * Status pictures_tim_review: every scene picture with what the scene should show, [다시 그리기] with a few
 * words, then [모두 좋아요 → 고객에게 보내기]. Tim's redraws are not the customer's fixes.
 */
export default async function PictureCheckPanel({ projectId }: { projectId: string }) {
  const p = await collectProgress(projectId);
  if (!p || p.project.status !== "pictures_tim_review") return null;
  const [jobs, came] = await Promise.all([
    db.aiJob.findMany({ where: { projectId, step: { in: ACTIVE } }, select: { sceneId: true } }),
    db.event.findFirst({ where: { projectId, type: "pictures_to_tim" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);
  const drawing = new Set(jobs.map((j) => j.sceneId));
  const timRedos = p.rows.reduce((n, r) => n + r.scene.assets.filter((a) => a.kind === "visual" && a.status === TIM_REDO).length, 0);

  return (
    <section className="card space-y-4 ring-2 ring-teal-600">
      <div className="space-y-1">
        <h2 className="text-xl font-bold">🖼 장면 그림 확인 — 고객에게 보내기 전에</h2>
        <p className="text-stone-600">
          이야기와 다르거나 이상한 그림은 [다시 그리기]를 누르세요. 무엇이 틀렸는지 한 줄 적으면 그 말을 넣어 다시 그려요 (비워 두면 같은 문장으로 새로 그려요).
          Tim이 다시 그린 것은 고객의 무료 고치기 횟수에 들어가지 않아요.
        </p>
        <p className="text-sm text-stone-500">
          {came ? `그림이 나온 지 ${agoText(came.createdAt)}` : ""} · 지금까지 Tim이 다시 그린 그림 {timRedos}장
          {drawing.size ? ` · 지금 ${drawing.size}장 다시 그리는 중` : ""}
        </p>
      </div>

      <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {p.rows.map((r, i) => {
          const s = r.scene;
          const a = r.latestVisual;
          const busy = drawing.has(s.id);
          // the redraw ended without a new picture (the PC failed): Tim asks again
          const failed = !busy && a?.status === TIM_REDO;
          const mine = s.assets.filter((x) => x.kind === "visual" && x.status === TIM_REDO).length;
          const canRedo = !busy && (failed || a?.status === "review") && a?.source === "ai" && a.mime.startsWith("image/");
          return (
            <li key={s.id} className="space-y-2 rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
              <p className="font-bold">
                장면 {i + 1}
                {mine ? <span className="ml-2 text-sm font-normal text-amber-800">Tim이 {mine}번 다시 그림</span> : null}
              </p>
              {s.choice === "title_card" ? (
                <p className="rounded bg-white p-3 text-stone-600">글자 화면 (그림 없음)</p>
              ) : busy ? (
                <p className="rounded bg-amber-50 p-6 text-center font-semibold text-amber-900">⏳ 다시 그리는 중… 잠시 뒤 새로 고쳐 보세요</p>
              ) : failed ? (
                <p className="rounded bg-red-50 p-6 text-center font-semibold text-red-800">다시 그리기가 되지 않았어요 (PC를 확인하고 한 번 더 눌러 주세요)</p>
              ) : a && a.mime.startsWith("image/") ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/file/asset/${a.id}`} alt={`장면 ${i + 1} 그림`} className="w-full rounded" />
              ) : a && a.mime.startsWith("video/") ? (
                <video src={`/api/file/asset/${a.id}`} controls className="w-full rounded" />
              ) : (
                <p className="rounded bg-white p-3 text-stone-500">그림 없음</p>
              )}
              {s.narration.trim() && <p className="text-sm text-stone-700">“{s.narration.trim()}”</p>}
              {s.visual.trim() && <p className="text-xs text-stone-500">그릴 것: {s.visual.trim()}</p>}
              {a?.source === "customer" && <p className="text-xs text-stone-500">고객 사진</p>}
              {canRedo && a && (
                <form action={timRedoPicture.bind(null, projectId, a.id)} className="flex gap-2">
                  <input name="note" placeholder="무엇이 틀렸나요? (예: 겨울인데 여름 같아요)" className="field min-w-0 flex-1 text-sm" />
                  <button className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-sm font-semibold ring-1 ring-stone-300">다시 그리기</button>
                </form>
              )}
            </li>
          );
        })}
      </ol>

      <SendPicturesButton action={sendPicturesToCustomerAdmin.bind(null, projectId)} disabled={drawing.size > 0} />
    </section>
  );
}
