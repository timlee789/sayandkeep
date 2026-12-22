import { collectProgress, exportRoot } from "@/lib/collect";
import { PICTURE_HOURS } from "@/lib/hours";
import { remakeBlocked } from "@/lib/photoGone";
import { CHOICE_LABEL, type Choice } from "@/lib/scenePlan";
import { askNarrationAdmin, canTestVoice, exportProjectPackage, fillTestNarration, makeSceneWithComfy, rejectAsset, renderVideo, resumeAiJobs, sendVideoToCustomer, setAiProvider, setEditMode, setSceneDuration, uploadNarrationsAdmin, uploadSceneAssetAdmin } from "@/app/admin/actions";
import { voiceOf } from "@/lib/voices";
import { CopyButton } from "./v9/Client";
import { db } from "@/lib/db";
import { macState, RELAY_FIX, WORKER_FIX } from "@/lib/workerBeat";
import ExportBox from "./ExportBox";
import { statusLabel } from "@/lib/status";

const PART: Record<string, string> = {
  done: "✓ 준비됨",
  review: "고객 확인 기다림",
  redo: "다시 만들어 달라고 함",
  waiting_customer: "고객(가족) 차례",
  waiting_tim: "Tim 차례",
  none: "—",
};
const SRC: Record<string, string> = { customer: "고객", helper: "가족(옛 링크)", tim: "Tim", ai: "AI" };

/** Admin: stage 8 checklist — upload AI pictures/narration, turn down a file, export the package. */
export default async function AssetBoard({ projectId }: { projectId: string }) {
  const p = await collectProgress(projectId);
  if (!p || p.project.stage < 8) return null;
  const { rows, done, total, project } = p;
  const [jobs, mac] = await Promise.all([
    db.aiJob.findMany({ where: { projectId }, orderBy: { createdAt: "desc" } }),
    macState(),
  ]);
  const photosGone = await remakeBlocked(projectId);
  const relayOn = mac.relay;
  // Tim 2026-12-11: v4 성우 — the first recording is automatic on the worker; after it, Tim's approval
  const narrEvents = await db.event.findMany({ where: { projectId, type: { in: ["narration_auto", "narration_auto_failed", "narration_wanted", "narration_remade_by_tim"] } }, orderBy: { createdAt: "desc" } });
  const autoTry = narrEvents.find((e) => e.type === "narration_auto" || e.type === "narration_auto_failed");
  const lastRun = narrEvents.find((e) => e.type !== "narration_wanted");
  const asking = narrEvents.some((e) => e.type === "narration_wanted" && !(e.detail as { doneAt?: string } | null)?.doneAt);
  const runError = (lastRun?.detail as { error?: string } | null)?.error;
  const activeJobs = jobs.filter((j) => !["done", "failed"].includes(j.step));
  const testVoice = await canTestVoice();
  const narrMissing = rows.map((r, i) => ({ r, n: i + 1 })).filter(({ r }) => r.narration === "waiting_tim");
  const visualMissing = rows.filter((r) => r.visual !== "done").length;
  const voice = voiceOf(project.voicePick);
  const waitingPictures = project.making === "v4" && !project.picturesOkAt;
  const script = narrMissing.map(({ r, n }) => `S${String(n).padStart(2, "0")}  ${r.scene.narration.trim()}`).join("\n\n");
  const STEP: Record<string, string> = {
    wake: "PC 켜는 중", t2i: "그림 만드는 중 (Krea 2)", copy: "그림 넘기는 중", i2v: "영상 만드는 중 (LTX 2.5)",
    copy_up: "영상 넘기는 중", upscale: "업스케일 중 (SeedVR2)", import: "가져오는 중", done: "완료", failed: "실패",
  };

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-lg font-bold">자료 모으기 (8단계)</h2>
        <span className="rounded-full bg-stone-100 px-3 py-1 text-sm font-semibold">
          {done} / {total} 장면 준비 {p.allDone ? "· 제작 준비 완료" : ""}
        </span>
      </div>
      {/* Tim 2026-12-04: why the video has not started yet, and the quickest way to finish it */}
      {project.status === "collecting_assets" && (
        <div className="space-y-3 rounded-xl bg-amber-50 p-4 ring-2 ring-amber-300">
          <h3 className="text-lg font-bold text-amber-900">🎬 영상은 아래가 다 모이면 저절로 만들어져요</h3>
          <ul className="space-y-1">
            {waitingPictures && <li>🖼 고객이 장면 그림을 확인하는 중이에요 (문자 · {PICTURE_HOURS}시간). 확인되면 움직이는 장면을 만들어요.</li>}
            {!waitingPictures && visualMissing > 0 && <li>🖼 그림·움직이는 장면 {visualMissing}개를 아직 만드는 중 (RTX 5090)</li>}
            {narrMissing.length > 0 ? (
              <li className="font-bold">
                🎙 내레이션 {narrMissing.length}장면이 없어요 — Tim 차례 ({narrMissing.map((x) => x.n).join(", ")}번 장면)
              </li>
            ) : (
              <li>🎙 내레이션 다 있음</li>
            )}
          </ul>
          {narrMissing.length > 0 && mac.typecast && (
            <div className="space-y-2 rounded-lg bg-white p-3 ring-1 ring-amber-200">
              {asking || (!autoTry && project.picturesOkAt) ? (
                <p className="font-semibold">⏳ Typecast로 녹음하는 중이에요{voice ? ` (목소리: ${voice.name})` : ""}. 1~2분 뒤 새로 고쳐 보세요.</p>
              ) : (
                <>
                  <p className="font-semibold">
                    {autoTry ? "자동 녹음이 다 되지 않았어요." : "아직 녹음 전이에요."} 다시 녹음은 Tim이 승인해야 해요 (Typecast 크레딧 사용).
                  </p>
                  {runError && <p className="text-sm text-red-700">멈춘 이유: {runError}</p>}
                  <form action={askNarrationAdmin.bind(null, projectId)}>
                    <button className="rounded-lg bg-teal-700 px-4 py-2 font-bold text-white">
                      ✓ 승인: Typecast로 녹음하기 ({narrMissing.map((x) => x.n).join(", ")}번 장면{voice ? ` · ${voice.name}` : ""})
                    </button>
                  </form>
                </>
              )}
            </div>
          )}
          {narrMissing.length > 0 && (
            <details open={!mac.typecast} className="space-y-2 rounded-lg bg-white p-3 ring-1 ring-amber-200">
              <summary className="cursor-pointer font-semibold">{mac.typecast ? "직접 만들어 올리기 (Typecast 웹에서)" : "Typecast에서 직접 만들어 올리기"}</summary>
              <p className="font-semibold">
                1) Typecast에서 아래 글로 내레이션 만들기{voice ? ` — 고객이 고른 목소리: ${voice.name} (${voice.typecast})` : ""}
              </p>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-stone-50 p-2 text-sm">{script}</pre>
              <CopyButton text={script} label="글 전체 복사" className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold ring-1 ring-stone-300" />
              <p className="pt-2 font-semibold">2) 장면마다 파일로 받아 한꺼번에 올리기</p>
              <p className="text-sm text-stone-600">파일 이름에 장면 번호를 넣어 주세요: S03.mp3, 3.wav, 03_내레이션.m4a → 3번 장면.</p>
              <form action={uploadNarrationsAdmin.bind(null, projectId)} className="flex flex-wrap items-center gap-2">
                <input type="file" name="files" accept="audio/*" multiple required className="text-sm" />
                <button className="rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white">내레이션 올리기</button>
              </form>
              {testVoice && (
                <form action={fillTestNarration.bind(null, projectId)} className="border-t border-amber-200 pt-2">
                  <button className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold ring-1 ring-stone-300">시험용: Mac 목소리로 빈 내레이션 채우기</button>
                  <span className="ml-2 text-xs text-stone-500">이 Mac에서 시험할 때만 보여요. 고객 영상에는 쓰지 마세요.</span>
                </form>
              )}
            </details>
          )}
          <p className="text-sm text-stone-600">‘제작 꾸러미 내보내기’는 Resolve로 편집할 파일을 Work 폴더에 내보내기만 해요. 영상은 만들지 않아요.</p>
        </div>
      )}

      <div className="space-y-2 rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
        <h3 className="font-bold">AI 그림·영상 만들기</h3>
        <form action={setAiProvider.bind(null, projectId)} className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-1">
            <input type="radio" name="aiProvider" value="comfyui" defaultChecked={project.aiProvider !== "atlas"} /> RTX 5090 ComfyUI (기본, 자동)
          </label>
          <label className="flex items-center gap-1">
            <input type="radio" name="aiProvider" value="atlas" defaultChecked={project.aiProvider === "atlas"} /> Atlas Cloud (선택, 유료 — 프롬프트로 만들어 올리기)
          </label>
          <button className="rounded-lg bg-white px-3 py-1 font-semibold ring-1 ring-stone-300">저장</button>
        </form>
        {project.aiProvider !== "atlas" && (
          <>
            <p className={`text-sm ${relayOn ? "text-teal-800" : "font-semibold text-red-700"}`}>
              {relayOn
                ? `${mac.worker ? "Mac 일꾼·" : ""}Work 중계 켜져 있음 — RTX 5090 ComfyUI로 요청합니다 (그림: Krea 2, 영상: LTX 2.5).`
                : mac.worker === false
                  ? `Mac 일꾼 신호가 없습니다${mac.seenAt ? ` (마지막 ${mac.seenAt.toLocaleString("ko-KR", { timeZone: "America/New_York" })})` : ""}. ${WORKER_FIX}. 켜지면 기다리던 작업이 이어집니다.`
                  : `Work 중계가 꺼져 있습니다. ${RELAY_FIX}. 켜지면 기다리던 작업이 이어집니다.`}
            </p>
            <p className="text-sm text-stone-600">
              진행 중 {activeJobs.length}개 · 결과는 Work 10_Projects/5_SayAndKeep/_ai_runs/{project.code}/ 에 요청·결과와 함께 보관.
            </p>
            <form action={resumeAiJobs.bind(null, projectId)}>
              <button className="rounded-lg bg-white px-3 py-1 text-sm font-semibold ring-1 ring-stone-300">진행 확인 (다시 이어 가기)</button>
            </form>
          </>
        )}
      </div>

      <div className="space-y-3 rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
        <h3 className="font-bold">영상 편집</h3>
        <form action={setEditMode.bind(null, projectId)} className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-1">
            <input type="radio" name="editMode" value="auto" defaultChecked={project.editMode !== "resolve"} /> AI 자동 편집 (기본)
          </label>
          <label className="flex items-center gap-1">
            <input type="radio" name="editMode" value="resolve" defaultChecked={project.editMode === "resolve"} /> DaVinci Resolve로 Tim이 편집 (선택)
          </label>
          <button className="rounded-lg bg-white px-3 py-1 font-semibold ring-1 ring-stone-300">저장</button>
        </form>
        {project.editMode === "resolve" ? (
          <p className="text-sm text-stone-600">다 모이면 아래 “제작 꾸러미 내보내기”로 Work 폴더에 내보내 Resolve에서 편집합니다.</p>
        ) : (
          <>
            <p className="text-sm text-stone-600">
              다 모이면 사이트가 장면 그림·목소리·자막으로 영상을 자동으로 엮습니다 (1920×1080, 사진은 천천히 확대, 장면마다 페이드). 상태:{" "}
              <b>{statusLabel(project.status)}</b>
            </p>
            {project.autoVideoPath && (
              <video src={`/api/file/video/${projectId}`} controls className="w-full max-w-2xl rounded-lg bg-black" />
            )}
            {project.videoComment && <p className="text-sm text-amber-900">고객 의견: “{project.videoComment}”</p>}
            {photosGone && <p className="text-sm text-stone-600">영상에 쓴 손님 사진을 지워서 이 영상은 다시 편집할 수 없어요. 완성된 영상은 그대로 있어요.</p>}
            <div className="flex flex-wrap gap-2">
              <form action={renderVideo.bind(null, projectId)}>
                <button disabled={project.status === "video_rendering" || photosGone} className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold ring-1 ring-stone-300 disabled:opacity-40">
                  {project.autoVideoPath ? "지금 자료로 다시 편집" : narrMissing.length ? "지금 자료로 편집하기 (빠진 내레이션은 소리 없이)" : "지금 자료로 편집하기"}
                </button>
              </form>
              {project.autoVideoPath && ["video_tim_review", "video_comment"].includes(project.status) && (
                <form action={sendVideoToCustomer.bind(null, projectId)}>
                  <button className="rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-bold text-white">고객에게 보여 주기</button>
                </form>
              )}
            </div>
          </>
        )}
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
              <form action={setSceneDuration.bind(null, projectId, s.id)} className="mt-1 flex items-center gap-2 text-xs">
                길이
                <input name="durationSec" type="number" min={2} max={120} defaultValue={s.durationSec} className="w-16 rounded border p-1" />초
                <button className="rounded bg-white px-2 py-0.5 ring-1 ring-stone-300">바꾸기</button>
                <span className="text-stone-500">(목소리가 더 길면 목소리에 맞춤)</span>
              </form>
              {r.visual === "redo" && r.latestVisual?.note && <p className="text-sm text-amber-900">고객: “{r.latestVisual.note}”</p>}
              {r.redos > 2 && <p className="text-sm font-semibold text-red-700">다시 만들기 {r.redos}번 — Tim이 고객과 직접 정해 주세요</p>}
              <ul className="mt-2 grid gap-2 sm:grid-cols-3">
                {s.assets.map((a) => (
                  <li key={a.id} className="rounded-lg bg-stone-50 p-2 text-xs ring-1 ring-stone-200">
                    {a.status === "gone" ? (
                      <p className="mb-1 rounded bg-white p-3 text-stone-500">손님 사진 — 지움</p>
                    ) : a.mime.startsWith("image/") ? (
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
                    {a.status !== "rejected" && a.status !== "gone" && (
                      <form action={rejectAsset.bind(null, projectId, a.id)}>
                        <button className="mt-1 underline">쓰지 않기</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
              {r.narrationBy === "tim" && r.narration === "done" && mac.typecast && project.making === "v4" && (
                <form action={askNarrationAdmin.bind(null, projectId)} className="mt-2">
                  <input type="hidden" name="sceneId" value={s.id} />
                  <button className="rounded-lg bg-white px-3 py-1 text-sm font-semibold ring-1 ring-stone-300">
                    🎙 이 장면 다시 녹음 (Tim 승인 · Typecast)
                  </button>
                </form>
              )}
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
              {(s.choice === "ai_image" || s.choice === "ai_video") && project.aiProvider !== "atlas" && (() => {
                const j = jobs.find((x) => x.sceneId === s.id);
                return (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    {j && (
                      <span className={j.step === "failed" ? "text-red-700" : "text-stone-600"}>
                        ComfyUI: {STEP[j.step] ?? j.step}
                        {j.error ? ` — ${j.error}` : ""}
                      </span>
                    )}
                    <form action={makeSceneWithComfy.bind(null, projectId, s.id)}>
                      <button className="rounded-lg bg-white px-3 py-1 font-semibold ring-1 ring-stone-300">
                        {j ? "ComfyUI로 다시 만들기" : "ComfyUI로 만들기"}
                      </button>
                    </form>
                  </div>
                );
              })()}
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
      <details open={project.editMode === "resolve"} className="rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
        <summary className="cursor-pointer font-bold">Resolve 편집용 제작 꾸러미 (영상은 만들지 않아요)</summary>
        <p className="my-2 text-sm text-stone-600">Work 폴더에 그림·목소리·대본을 내보내요. DaVinci Resolve로 Tim이 직접 편집할 때만 쓰세요.</p>
        {project.exportedTo && <p className="mb-2 break-all text-sm">마지막으로 내보낸 곳: {project.exportedTo}</p>}
        {!p.allDone && <p className="mb-2 text-sm text-amber-800">아직 모이지 않은 장면이 있습니다. 지금 내보내면 있는 것만 들어갑니다.</p>}
        <ExportBox action={exportProjectPackage.bind(null, projectId)} defaultName={`${project.code}_Story`} root={exportRoot()} />
      </details>
    </section>
  );
}
