import { db } from "@/lib/db";
import ReadAloud from "@/components/ReadAloud";
import SceneUpload from "@/components/SceneUpload";
import {
  CHOICE_LABEL,
  planIssues,
  VOICE_LABEL,
  type Choice,
} from "@/lib/scenePlan";
import { Waiting } from "./PlanStages";
import {
  chooseScene,
  confirmScenePlan,
  setAiRefConsent,
  setNarrationVoice,
} from "./actions";

const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

/** Stage 7 for the customer: for each scene, choose how it is shown. One press per scene. */
export async function ScenePlanStage({
  token,
  projectId,
  status,
}: {
  token: string;
  projectId: string;
  status: string;
}) {
  if (status === "scene_preparing") {
    return (
      <Waiting
        title="장면마다 준비하고 있어요"
        body="장면마다 어떻게 보여 드릴지 제안을 만들고 있어요. 조금 뒤에 다시 열어 주세요."
      />
    );
  }
  if (status !== "scene_planning") {
    return (
      <Waiting
        title="정해 주셔서 고맙습니다"
        body="담당자가 장면 계획을 확인하고 다음 단계(사진·영상 모으기)와 비용 안내를 위해 연락드릴게요."
      />
    );
  }

  const [project, sc, showings] = await Promise.all([
    db.project.findUniqueOrThrow({ where: { id: projectId } }),
    db.scenario.findFirst({
      where: { projectId, status: "approved" },
      orderBy: { version: "desc" },
      include: { scenes: { orderBy: { order: "asc" } } },
    }),
    db.showing.findMany({
      where: { projectId },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const hasVoice =
    (await db.telling.count({
      where: { projectId, kind: "voice", excluded: false },
    })) > 0;
  if (!sc)
    return <Waiting title="잠시만요" body="시나리오를 다시 확인하고 있어요." />;
  const issues = await planIssues(projectId);
  const usesAi = sc.scenes.some(
    (s) => s.choice === "ai_image" || s.choice === "ai_video",
  );
  const hasMedia = showings.some((x) => x.familyOk);
  const intro =
    "이제 장면마다 무엇으로 보여 드릴지 정해요. 저희가 먼저 골라 두었어요. 그대로 두셔도 되고, 바꾸고 싶은 장면만 눌러 바꾸시면 돼요.";

  const pill = (active: boolean) =>
    `w-full min-h-14 rounded-2xl px-3 text-left text-lg font-semibold ring-1 ${
      active
        ? "bg-teal-700 text-white ring-teal-700"
        : "bg-white ring-stone-300"
    }`;

  return (
    <div className="space-y-5">
      <div className="card bg-teal-50 ring-teal-100">
        <p className="text-xl">{intro}</p>
        <ReadAloud text={intro} />
      </div>

      <section className="card space-y-3">
        <h2 className="text-xl font-bold">
          영상 속 말은 누구 목소리로 할까요?
        </h2>
        {Object.entries(VOICE_LABEL)
          .filter(
            ([v]) =>
              v !== "mix" || hasVoice || project.narrationVoice === "mix",
          )
          .map(([v, label]) => (
            <form key={v} action={setNarrationVoice.bind(null, token, v)}>
              <button
                aria-pressed={project.narrationVoice === v}
                className={pill(project.narrationVoice === v)}
              >
                {project.narrationVoice === v ? "✓ " : ""}
                {label}
                {v === "typecast" && (
                  <span className="ml-1 text-base font-normal">(기본)</span>
                )}
                {v === "self" && (
                  <span className="ml-1 text-base font-normal">(원하시면)</span>
                )}
              </button>
            </form>
          ))}
        {project.narrationVoice === "self" && (
          <p className="text-lg text-stone-600">
            다음 단계에서 장면마다 대본을 보시며 한 줄씩 녹음하시면 돼요.
          </p>
        )}
      </section>

      <ol className="space-y-4">
        {sc.scenes.map((s, i) => {
          const media = showings.filter(
            (x) =>
              arr(s.choiceShowingIds).includes(x.id) ||
              arr(s.showingIds).includes(x.id),
          );
          const options: Choice[] = [
            ...(media.length ? (["customer_media"] as Choice[]) : []),
            ...(s.shotGuide ? (["shoot_self"] as Choice[]) : []),
            ...(s.aiPrompt ? (["ai_image"] as Choice[]) : []),
            ...(s.method === "ai_video" || s.choice === "ai_video"
              ? (["ai_video"] as Choice[])
              : []),
            "title_card",
          ];
          if (s.choice && !options.includes(s.choice as Choice))
            options.unshift(s.choice as Choice);
          const heard =
            s.sound === "original"
              ? `어르신의 실제 목소리: “${s.originalQuote}”`
              : s.sound === "music"
                ? "음악만"
                : `“${s.narration}”`;
          return (
            <li key={s.id} className="card space-y-3">
              <div className="flex items-baseline justify-between">
                <p className="text-lg font-bold text-teal-800">장면 {i + 1}</p>
                <p className="text-base text-stone-500">{s.durationSec}초쯤</p>
              </div>
              <p className="text-xl">{s.visual}</p>
              <p className="text-lg text-stone-600">들리는 말: {heard}</p>
              <div className="space-y-2">
                {options.map((c) => (
                  <form key={c} action={chooseScene.bind(null, token, s.id, c)}>
                    <button
                      aria-pressed={s.choice === c}
                      className={pill(s.choice === c)}
                    >
                      {s.choice === c ? "✓ " : ""}
                      {CHOICE_LABEL[c]}
                    </button>
                  </form>
                ))}
              </div>
              {s.choice === "customer_media" &&
                media.map((m) =>
                  m.mime.startsWith("image/") ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={m.id}
                      src={`/api/file/showing/${m.id}?t=${token}`}
                      alt="보여 주신 사진"
                      className="max-h-56 w-full rounded-xl object-contain"
                    />
                  ) : (
                    <p key={m.id} className="text-lg">
                      보여 주신 영상
                    </p>
                  ),
                )}
              {s.choice === "shoot_self" && s.shotGuide && (
                <div className="rounded-2xl bg-stone-100 p-3 text-lg">
                  <p className="font-semibold">이렇게 찍어 주시면 돼요</p>
                  <p className="whitespace-pre-wrap">{s.shotGuide}</p>
                  <ReadAloud text={s.shotGuide} />
                  <p className="mt-1 text-base text-stone-500">
                    찍는 것은 다음 단계에서 해요.
                  </p>
                </div>
              )}
              {(s.choice === "ai_image" || s.choice === "ai_video") && (
                <p className="rounded-2xl bg-stone-100 p-3 text-lg">
                  얼굴이 드러나지 않게, 실제 사진처럼 보이지 않게 그려요. 다
                  되면 먼저 보여 드리고 확인받을게요.
                </p>
              )}
              <SceneUpload token={token} sceneId={s.id} />
            </li>
          );
        })}
      </ol>

      {usesAi && hasMedia && (
        <section className="card space-y-3">
          <h2 className="text-xl font-bold">
            보여 주신 사진을 AI 그림의 참고로 써도 될까요?
          </h2>
          <p className="text-lg text-stone-600">
            예전 모습이나 장소를 비슷하게 그리는 데만 씁니다. 사진이 밖으로
            나가지 않아요.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <form action={setAiRefConsent.bind(null, token, true)}>
              <button
                aria-pressed={project.aiRefConsent === true}
                className={pill(project.aiRefConsent === true)}
              >
                {project.aiRefConsent === true ? "✓ " : ""}써도 돼요
              </button>
            </form>
            <form action={setAiRefConsent.bind(null, token, false)}>
              <button
                aria-pressed={project.aiRefConsent === false}
                className={pill(project.aiRefConsent === false)}
              >
                {project.aiRefConsent === false ? "✓ " : ""}쓰지 말아 주세요
              </button>
            </form>
          </div>
        </section>
      )}

      <section className="card space-y-3">
        {issues.length > 0 ? (
          <ul className="space-y-1 text-lg text-amber-800">
            {issues.map((x) => (
              <li key={x}>• {x}</li>
            ))}
          </ul>
        ) : (
          <form action={confirmScenePlan.bind(null, token)}>
            <button className="btn-primary w-full">이렇게 정할게요</button>
          </form>
        )}
      </section>
    </div>
  );
}
