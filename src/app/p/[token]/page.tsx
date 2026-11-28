import { Suspense } from "react";
import { db } from "@/lib/db";
import { resolveToken } from "@/lib/access";
import { scopeSummary } from "@/lib/flow";
import { DEFAULT_OPENING, SCOPE_CHOICES, SCOPE_LABEL, type ScopeKey } from "@/lib/scope";
import TellPanel from "@/components/TellPanel";
import ReadAloud from "@/components/ReadAloud";
import { Collect, PlanReview, Waiting } from "./PlanStages";
import { FollowUps } from "./FollowUps";
import { DraftStage } from "./DraftStage";
import { ScenarioStage } from "./ScenarioStage";
import { ScenePlanStage } from "./ScenePlanStage";
import { CollectStage, HelperStage } from "./CollectStage";
import {
  answerScope,
  askCard,
  backToTelling,
  confirmSummary,
  giveConsent,
  tell,
  wrapUp,
} from "./actions";

export default function Page({ params, searchParams }: PageProps<"/p/[token]">) {
  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-4 py-6">
      <Suspense fallback={<p className="py-20 text-center text-xl text-stone-500">여는 중…</p>}>
        <Story params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

function Header({ stage }: { stage: number }) {
  return (
    <header className="mb-5 flex items-center justify-between">
      <span className="text-lg font-bold text-teal-800">SayAndKeep</span>
      <span className="rounded-full bg-stone-200 px-3 py-1 text-base font-semibold text-stone-700">
        {stage} / 8
      </span>
    </header>
  );
}

async function Story({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const group = (await searchParams).g;
  const found = await resolveToken(token);
  if (!found) {
    return (
      <div className="card mt-10 text-center">
        <h1 className="text-2xl font-bold">이 링크는 쓸 수 없어요</h1>
        <p className="mt-3 text-xl text-stone-700">
          링크가 바뀌었을 수 있습니다. 받으신 분께 새 링크를 부탁해 주세요.
        </p>
      </div>
    );
  }
  const { participant, project } = found;

  // Family link (stage 8): only the scenes to film, nothing of the story.
  if (participant.role === "helper") {
    const ok = await db.consent.count({ where: { participantId: participant.id, kind: "helper_upload", value: true } });
    return (
      <>
        <header className="mb-5">
          <span className="text-lg font-bold text-teal-800">SayAndKeep</span>
        </header>
        <HelperStage token={token} projectId={project.id} helperId={participant.id} helperName={participant.name} consented={ok > 0} />
      </>
    );
  }

  const consented = await db.consent.count({
    where: { participantId: participant.id, value: true },
  });
  if (!consented) {
    return (
      <>
        <Header stage={1} />
        <div className="card">
          <h1 className="text-2xl font-bold">{participant.name}님, 반갑습니다</h1>
          <p className="mt-3 text-xl">
            들려주시는 이야기와 보여주시는 사진으로 영상이나 책을 만들어 드립니다. 시작하기 전에 두
            가지만 알려 드릴게요.
          </p>
          <ul className="mt-4 space-y-3 text-xl">
            <li>• 말씀하신 목소리와 글, 올리신 사진은 저장됩니다.</li>
            <li>• 저장된 내용은 글로 옮기고 정리하는 데 AI를 씁니다.</li>
            <li>• 완성된 것을 누구에게 보여 줄지는 나중에 직접 정하십니다.</li>
          </ul>
          <form action={giveConsent.bind(null, token)} className="mt-6">
            <button className="btn-primary w-full">네, 시작할게요</button>
          </form>
        </div>
      </>
    );
  }

  const [guide, tellings, showings, messages, summary] = await Promise.all([
    db.projectGuide.findUnique({ where: { projectId: project.id } }),
    db.telling.findMany({ where: { projectId: project.id }, orderBy: { createdAt: "asc" } }),
    db.showing.findMany({ where: { projectId: project.id }, orderBy: { createdAt: "asc" } }),
    db.guideMessage.findMany({ where: { projectId: project.id }, orderBy: { createdAt: "asc" } }),
    scopeSummary(project.id),
  ]);

  const openAsk = messages.find((m) => m.kind === "scope_ask" && !m.answeredAt);

  type Item =
    | { at: Date; type: "telling"; t: (typeof tellings)[number] }
    | { at: Date; type: "showing"; s: (typeof showings)[number] }
    | { at: Date; type: "guide"; m: (typeof messages)[number] };
  const timeline: Item[] = [
    ...tellings.map((t) => ({ at: t.createdAt, type: "telling" as const, t })),
    ...showings.map((s) => ({ at: s.createdAt, type: "showing" as const, s })),
    ...messages
      .filter((m) => m.kind !== "scope_ask")
      .map((m) => ({ at: m.createdAt, type: "guide" as const, m })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  if (project.status === "plan_customer_review") {
    return (
      <>
        <Header stage={2} />
        <PlanReview token={token} projectId={project.id} />
      </>
    );
  }
  if (project.status === "collecting") {
    return (
      <>
        <Header stage={3} />
        <Collect
          token={token}
          projectId={project.id}
          group={typeof group === "string" ? group : undefined}
          showHint={guide?.showHint || undefined}
        />
      </>
    );
  }
  if (project.status === "followup") {
    return (
      <>
        <Header stage={4} />
        <FollowUps token={token} projectId={project.id} />
      </>
    );
  }
  if (project.stage === 4) {
    return (
      <>
        <Header stage={4} />
        <Waiting
          title="이야기 잘 받았습니다"
          body="들려주신 이야기와 사진을 살펴보고 있어요. 더 필요한 것이 있으면 한두 가지만 여쭐게요. 조금 뒤에 다시 열어 주세요."
        />
      </>
    );
  }
  if (project.stage >= 8) {
    return (
      <>
        <Header stage={8} />
        <CollectStage token={token} projectId={project.id} />
      </>
    );
  }
  if (project.stage >= 7) {
    return (
      <>
        <Header stage={7} />
        <ScenePlanStage token={token} projectId={project.id} status={project.status} />
      </>
    );
  }
  if (project.stage === 6) {
    return (
      <>
        <Header stage={6} />
        <ScenarioStage token={token} projectId={project.id} status={project.status} />
      </>
    );
  }
  if (project.stage === 5) {
    return (
      <>
        <Header stage={5} />
        <DraftStage token={token} projectId={project.id} status={project.status} />
      </>
    );
  }
  if (project.stage > 1 || project.status === "plan_pending") {
    return (
      <>
        <Header stage={2} />
        <Waiting
          title="이야기 잘 받았습니다"
          body="들려주신 이야기로 “이렇게 만들겠습니다” 하는 기획서를 준비하고 있어요. 준비되면 연락드릴게요."
        />
        <SummaryList summary={summary} tellings={tellings.length} showings={showings.length} />
      </>
    );
  }

  const reviewing = project.status === "scope_review";

  return (
    <>
      <Header stage={1} />

      <div className="card bg-teal-50 ring-teal-100">
        <p className="text-xl">{guide?.opening || DEFAULT_OPENING}</p>
        <ReadAloud text={guide?.opening || DEFAULT_OPENING} />
      </div>

      <ol className="mt-5 space-y-4">
        {timeline.map((item) => {
          if (item.type === "telling") {
            const t = item.t;
            return (
              <li key={`t-${t.id}`} className="ml-8 rounded-3xl bg-stone-800 p-4 text-white">
                {t.kind === "voice" ? (
                  <>
                    <p className="mb-2 text-base text-stone-300">
                      말씀하신 목소리{t.durationSec ? ` · ${Math.ceil(t.durationSec / 60)}분쯤` : ""}
                    </p>
                    <audio
                      controls
                      preload="none"
                      src={`/api/file/voice/${t.id}?t=${token}`}
                      className="w-full"
                    />
                    {t.text && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-lg text-stone-300">글로 옮긴 것 보기</summary>
                        <p className="mt-2 whitespace-pre-wrap text-xl">{t.text}</p>
                      </details>
                    )}
                  </>
                ) : (
                  <p className="whitespace-pre-wrap text-xl">{t.text}</p>
                )}
              </li>
            );
          }
          if (item.type === "showing") {
            const s = item.s;
            const src = `/api/file/showing/${s.id}?t=${token}`;
            return (
              <li key={`s-${s.id}`} className="ml-8 rounded-3xl bg-stone-800 p-4 text-white">
                {s.mime.startsWith("image/") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={src} alt={s.note || "보여주신 사진"} className="w-full rounded-2xl" />
                ) : s.mime.startsWith("video/") ? (
                  <video controls preload="metadata" src={src} className="w-full rounded-2xl" />
                ) : (
                  <p className="text-xl">보여주신 자료: {s.originalName}</p>
                )}
                {s.note && <p className="mt-2 whitespace-pre-wrap text-xl">{s.note}</p>}
              </li>
            );
          }
          const m = item.m;
          return (
            <li
              key={`m-${m.id}`}
              className={`mr-8 rounded-3xl p-4 text-xl ring-1 ${
                m.kind === "card" ? "bg-amber-50 ring-amber-200" : "bg-white ring-stone-200"
              }`}
            >
              {m.kind === "card" && (
                <p className="mb-1 text-base font-semibold text-amber-800">이런 이야기는 어떠세요</p>
              )}
              <p>{m.text}</p>
              <ReadAloud text={m.text} />
            </li>
          );
        })}
      </ol>

      {openAsk && (
        <ScopeAsk
          token={token}
          id={openAsk.id}
          text={openAsk.text}
          scopeKey={openAsk.scopeKey as ScopeKey}
          proposed={openAsk.proposed}
        />
      )}

      {!reviewing && (
        <div className="mt-5">
          <TellPanel
            token={token}
            tell={tell.bind(null, token)}
            askCard={askCard.bind(null, token)}
            showHint={guide?.showHint || undefined}
          />
          {tellings.length + showings.length > 0 && (
            <div className="mt-5 text-center">
              <p className="text-lg text-stone-600">
                들려주신 이야기는 모두 저장돼 있어요. 오늘은 여기까지 하고 나중에 이어 하셔도 됩니다.
              </p>
              <form action={wrapUp.bind(null, token)} className="mt-3">
                <button className="btn-secondary w-full">이야기를 다 했어요</button>
              </form>
            </div>
          )}
        </div>
      )}

      {reviewing && !openAsk && (
        <div className="card mt-5">
          <h2 className="text-2xl font-bold">이렇게 이해했습니다</h2>
          <SummaryRows summary={summary} />
          <p className="mt-3 text-lg text-stone-600">
            이야기 {tellings.length}번, 사진·영상 {showings.length}개를 받았어요.
          </p>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <form action={confirmSummary.bind(null, token)}>
              <button className="btn-primary w-full">맞아요</button>
            </form>
            <form action={backToTelling.bind(null, token)}>
              <button className="btn-secondary w-full">더 이야기할게요</button>
            </form>
          </div>
        </div>
      )}

      {!reviewing && (
        <SummaryList summary={summary} tellings={tellings.length} showings={showings.length} />
      )}
    </>
  );
}

type Summary = { key: ScopeKey; value: string | null }[];

function SummaryRows({ summary }: { summary: Summary }) {
  return (
    <dl className="mt-4 divide-y divide-stone-200">
      {summary.map((s) => (
        <div key={s.key} className="py-3">
          <dt className="text-base font-semibold text-stone-500">{SCOPE_LABEL[s.key]}</dt>
          <dd className="text-xl">{s.value ?? <span className="text-stone-400">아직 정하지 않았어요</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

function SummaryList(props: { summary: Summary; tellings: number; showings: number }) {
  const known = props.summary.filter((s) => s.value);
  if (!known.length && !props.tellings && !props.showings) return null;
  return (
    <section className="mt-6 rounded-3xl bg-stone-100 p-5">
      <h2 className="text-lg font-bold text-stone-700">지금까지 들은 것</h2>
      <p className="mt-1 text-lg text-stone-600">
        이야기 {props.tellings}번 · 사진·영상 {props.showings}개
      </p>
      {known.length > 0 && <SummaryRows summary={known} />}
    </section>
  );
}

function ScopeAsk(props: {
  token: string;
  id: string;
  text: string;
  scopeKey: ScopeKey;
  proposed: string | null;
}) {
  const action = answerScope.bind(null, props.token, props.id);
  const choices = SCOPE_CHOICES[props.scopeKey];
  return (
    <section className="card mt-5 ring-2 ring-teal-600">
      <p className="text-base font-semibold text-teal-800">하나만 확인할게요</p>
      <p className="mt-1 text-xl font-semibold">{props.text}</p>
      <ReadAloud text={props.text} />
      <form action={action} className="mt-4 space-y-3">
        {props.proposed ? (
          <div className="grid grid-cols-2 gap-3">
            <button name="choice" value="yes" className="btn-primary">
              맞아요
            </button>
            <button name="choice" value="later" className="btn-secondary">
              나중에 정할게요
            </button>
          </div>
        ) : (
          <>
            {choices && (
              <div className="grid grid-cols-2 gap-3">
                {choices.map((c) => (
                  <button
                    key={c}
                    name="choice"
                    value={c === "아직 모르겠어요" ? "later" : c}
                    className="btn-secondary"
                  >
                    {c}
                  </button>
                ))}
              </div>
            )}
            {!choices && (
              <>
                <textarea
                  name="value"
                  rows={2}
                  aria-label="답"
                  className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none"
                  placeholder="편하게 적어 주세요"
                />
                <div className="grid grid-cols-2 gap-3">
                  <button className="btn-primary">보내기</button>
                  <button name="choice" value="later" className="btn-secondary">
                    나중에 정할게요
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </form>
      {props.proposed && (
        <form action={action} className="mt-3 flex gap-2">
          <input
            name="value"
            aria-label="다르게 말하기"
            className="min-w-0 flex-1 rounded-2xl border border-stone-300 p-3 text-lg focus:border-teal-700 focus:outline-none"
            placeholder="아니에요, 이렇게 고쳐 주세요"
          />
          <button className="rounded-2xl bg-stone-100 px-4 text-lg font-bold ring-1 ring-stone-300">
            고치기
          </button>
        </form>
      )}
    </section>
  );
}
