import ReadAloud from "@/components/ReadAloud";
import AssetUpload from "@/components/AssetUpload";
import SceneRecorder from "@/components/SceneRecorder";
import { collectProgress, MAX_AI_REDOS } from "@/lib/collect";
import { Waiting } from "./PlanStages";
import { FeedbackBox } from "./DraftStage";
import { approveAsset, approveVideo, commentVideo, redoAsset } from "./actions";

/** Stage 8 for the customer: the scene checklist — film, read aloud, check AI pictures. */
export async function CollectStage({ token, projectId }: { token: string; projectId: string }) {
  const p = await collectProgress(projectId);
  if (!p) return <Waiting title="잠시만요" body="장면 계획을 다시 확인하고 있어요." />;
  const { rows, done, total, allDone } = p;

  const status = p.project.status;
  if (status === "video_customer_review") {
    const intro = "영상이 나왔어요. 끝까지 보시고 괜찮으시면 ‘좋아요’를 눌러 주세요.";
    return (
      <div className="space-y-5">
        <div className="card bg-teal-50 ring-teal-100">
          <p className="text-xl">{intro}</p>
          <ReadAloud text={intro} />
        </div>
        <video src={`/api/file/video/${projectId}?t=${token}`} controls playsInline className="w-full rounded-2xl bg-black" />
        <section className="card space-y-3">
          <form action={approveVideo.bind(null, token)}>
            <button className="btn-primary w-full">좋아요</button>
          </form>
          <details>
            <summary className="cursor-pointer text-lg font-semibold text-teal-800">고칠 곳이 있어요</summary>
            <form action={commentVideo.bind(null, token)} className="mt-2 space-y-2">
              <textarea name="text" rows={3} required aria-label="고칠 곳" placeholder="몇 번째 장면에서 무엇을 바꾸면 좋을지 적어 주세요" className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none" />
              <button className="btn-secondary w-full">보내기</button>
            </form>
          </details>
        </section>
      </div>
    );
  }
  if (status === "video_approved") {
    const body = "영상이 완성됐어요. 함께해 주셔서 고맙습니다.";
    return (
      <div className="space-y-5">
        <div className="card text-center">
          <h1 className="text-2xl font-bold">완성됐어요</h1>
          <p className="mt-3 text-xl text-stone-700">{body}</p>
          <ReadAloud text={body} />
        </div>
        <video src={`/api/file/video/${projectId}?t=${token}`} controls playsInline className="w-full rounded-2xl bg-black" />
        <FeedbackBox token={token} projectId={projectId} />
      </div>
    );
  }
  if (allDone || status.startsWith("video_")) {
    const body =
      status === "video_comment"
        ? "말씀해 주신 곳을 담당자가 보고 고치고 있어요. 다 되면 다시 보여 드릴게요."
        : "영상에 필요한 사진, 영상, 목소리가 모두 모였어요. 이제 영상으로 엮고 있어요. 다 되면 보여 드릴게요.";
    return (
      <div className="space-y-5">
        <div className="card text-center">
          <h1 className="text-2xl font-bold">{status === "video_comment" ? "고치고 있어요" : "다 모였어요. 고맙습니다"}</h1>
          <p className="mt-3 text-xl text-stone-700">{body}</p>
          <ReadAloud text={body} />
        </div>
      </div>
    );
  }

  const intro = `영상에 쓸 것을 장면마다 모아요. ${total}장면 중 ${done}장면이 준비됐어요. 할 수 있는 것부터 하시면 돼요.`;

  return (
    <div className="space-y-5">
      <div className="card bg-teal-50 ring-teal-100">
        <p className="text-xl">{intro}</p>
        <ReadAloud text={intro} />
        <div className="mt-3 h-3 overflow-hidden rounded-full bg-white">
          <div className="h-full bg-teal-700" style={{ width: `${Math.round((done / Math.max(total, 1)) * 100)}%` }} />
        </div>
      </div>

      <ol className="space-y-4">
        {rows.map((r, i) => {
          const s = r.scene;
          const ready = r.visual === "done" && (r.narration === "done" || r.narration === "none");
          const v = r.latestVisual;
          return (
            <li key={s.id} className={`card space-y-3 ${ready ? "opacity-80" : ""}`}>
              <div className="flex items-baseline justify-between">
                <p className="text-lg font-bold text-teal-800">장면 {i + 1}</p>
                <p className={`text-base font-semibold ${ready ? "text-teal-700" : "text-stone-500"}`}>{ready ? "✓ 준비됐어요" : "할 일이 있어요"}</p>
              </div>
              <p className="text-xl">{s.visual}</p>

              {/* What is seen */}
              {r.visual === "waiting_customer" && s.choice === "shoot_self" && (
                <div className="space-y-2 rounded-2xl bg-stone-100 p-3">
                  <p className="text-lg font-semibold">이 장면을 찍어 주세요</p>
                  {s.shotGuide && <p className="whitespace-pre-wrap text-lg">{s.shotGuide}</p>}
                  {s.shotGuide && <ReadAloud text={s.shotGuide} />}
                  <AssetUpload token={token} sceneId={s.id} kind="visual" accept="image/*,video/*" label="📷 찍은 것 올리기" primary />
                </div>
              )}
              {r.visual === "waiting_customer" && s.choice === "customer_media" && (
                <AssetUpload token={token} sceneId={s.id} kind="visual" accept="image/*,video/*" label="📷 이 장면에 쓸 사진 올리기" primary />
              )}
              {(r.visual === "waiting_tim" || r.visual === "redo") && (
                <p className="rounded-2xl bg-stone-100 p-3 text-lg">
                  {s.choice === "shoot_tim" ? "담당자가 찍을 장면이에요." : r.visual === "redo" ? "말씀하신 대로 다시 그리고 있어요." : "그림을 만들고 있어요. 다 되면 여기서 보여 드릴게요."}
                </p>
              )}
              {r.visual === "review" && v && (
                <div className="space-y-2 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
                  <p className="text-lg font-semibold">이 장면 그림이에요. 괜찮으세요?</p>
                  {v.mime.startsWith("image/") ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/file/asset/${v.id}?t=${token}`} alt={`장면 ${i + 1} 그림`} className="w-full rounded-xl" />
                  ) : (
                    <video src={`/api/file/asset/${v.id}?t=${token}`} controls className="w-full rounded-xl" />
                  )}
                  <form action={approveAsset.bind(null, token, v.id)}>
                    <button className="btn-primary w-full">좋아요</button>
                  </form>
                  {r.redos < MAX_AI_REDOS ? (
                    <details>
                      <summary className="cursor-pointer py-1 text-lg font-semibold text-teal-800">다시 만들어 주세요</summary>
                      <form action={redoAsset.bind(null, token, v.id)} className="mt-2 space-y-2">
                        <textarea name="note" rows={2} aria-label="바꾸고 싶은 것" placeholder="어떻게 바꾸면 좋을지 적어 주세요 (예: 더 밝게)" className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none" />
                        <button className="btn-secondary w-full">이렇게 다시 만들어 주세요</button>
                      </form>
                    </details>
                  ) : (
                    <form action={redoAsset.bind(null, token, v.id)}>
                      <button className="btn-secondary w-full">마음에 안 들어요 (담당자가 연락드릴게요)</button>
                    </form>
                  )}
                </div>
              )}
              {r.visual === "done" && v && s.choice !== "customer_media" && (
                <p className="text-lg text-teal-700">✓ {v.source === "ai" ? "그림이 정해졌어요" : "찍은 것이 왔어요"}</p>
              )}
              {s.choice === "title_card" && <p className="text-lg text-teal-700">✓ 글자 화면이에요</p>}
              {s.choice === "customer_media" && r.visual === "done" && <p className="text-lg text-teal-700">✓ 보여 주신 사진을 써요</p>}

              {/* What is heard */}
              {r.narrationBy === "customer" && (
                <div className="space-y-2 rounded-2xl bg-stone-100 p-3">
                  <p className="text-base font-semibold text-stone-500">이 장면에서 읽을 말</p>
                  <p className="text-2xl leading-relaxed">{s.narration}</p>
                  {r.narrationAsset ? (
                    <>
                      <audio controls preload="none" src={`/api/file/asset/${r.narrationAsset.id}?t=${token}`} className="w-full" />
                      {r.narrationAsset.match !== null && r.narrationAsset.match < 0.7 ? (
                        <p className="text-lg text-amber-800">대본과 조금 다르게 들려요. 괜찮으면 그대로 두시고, 원하시면 다시 녹음하셔도 돼요.</p>
                      ) : (
                        <p className="text-lg text-teal-700">✓ 녹음이 왔어요</p>
                      )}
                      <SceneRecorder token={token} sceneId={s.id} redo />
                    </>
                  ) : (
                    <SceneRecorder token={token} sceneId={s.id} />
                  )}
                </div>
              )}
              {r.narrationBy === "tim" && (
                <p className="text-lg text-stone-600">{r.narration === "done" ? "✓ 목소리가 준비됐어요" : "목소리는 저희가 준비해요."}</p>
              )}
            </li>
          );
        })}
      </ol>

    </div>
  );
}
