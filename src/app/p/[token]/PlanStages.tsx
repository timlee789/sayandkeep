import Link from "next/link";
import { db } from "@/lib/db";
import { currentPlan } from "@/lib/plan";
import TellPanel from "@/components/TellPanel";
import ReadAloud from "@/components/ReadAloud";
import {
  askCard,
  chooseTitle,
  confirmPlan,
  finishCollecting,
  moveItem,
  requestPlanChange,
  tell,
  toggleItem,
} from "./actions";

const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

export function Waiting({ title, body }: { title: string; body: string }) {
  return (
    <div className="card text-center">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="mt-3 text-xl text-stone-700">{body}</p>
      <ReadAloud text={`${title}. ${body}`} />
    </div>
  );
}

/** Stage 2: "이런 이야기로 만들겠습니다" — keep, take out, reorder, or ask for another direction. */
export async function PlanReview({ token, projectId }: { token: string; projectId: string }) {
  const plan = await currentPlan(projectId);
  if (!plan || plan.status !== "customer_review") {
    return <Waiting title="기획서를 준비하고 있어요" body="들려주신 이야기로 만들 모습을 정리하고 있어요. 조금 뒤에 다시 열어 주세요." />;
  }
  const items = [...plan.items].sort((a, b) => a.order - b.order);
  const kept = items.filter((i) => !i.excluded).length;
  const intro = "들려주신 이야기로 이렇게 만들어 보려고 합니다. 빼고 싶은 이야기는 빼시고, 순서도 바꾸실 수 있어요.";

  return (
    <div className="space-y-5">
      <div className="card bg-teal-50 ring-teal-100">
        <p className="text-xl">{intro}</p>
        <ReadAloud text={intro} />
      </div>

      <section className="card">
        <p className="text-base font-semibold text-stone-500">제목</p>
        <div className="mt-2 space-y-2">
          {arr(plan.titles).map((t) => (
            <form key={t} action={chooseTitle.bind(null, token, t)}>
              <button
                className={`w-full rounded-2xl p-4 text-left text-xl font-semibold ring-1 ${
                  plan.chosenTitle === t ? "bg-teal-700 text-white ring-teal-700" : "bg-white ring-stone-300"
                }`}
                aria-pressed={plan.chosenTitle === t}
              >
                {plan.chosenTitle === t ? "✓ " : ""}
                {t}
              </button>
            </form>
          ))}
        </div>
        {plan.oneLine && <p className="mt-4 text-xl">{plan.oneLine}</p>}
        <dl className="mt-3 space-y-1 text-lg text-stone-600">
          {plan.audience && (
            <div className="flex gap-2">
              <dt className="shrink-0 font-semibold">누구에게</dt>
              <dd>{plan.audience}</dd>
            </div>
          )}
          {plan.form && (
            <div className="flex gap-2">
              <dt className="shrink-0 font-semibold">어떤 모습으로</dt>
              <dd>{plan.form}</dd>
            </div>
          )}
        </dl>
      </section>

      <ol className="space-y-4">
        {items.map((item, idx) => (
          <li key={item.id} className={`card ${item.excluded ? "opacity-60" : ""}`}>
            <p className="text-base font-semibold text-teal-800">
              {item.excluded ? "뺀 이야기" : `이야기 ${items.slice(0, idx + 1).filter((i) => !i.excluded).length}`}
            </p>
            <h2 className={`text-2xl font-bold ${item.excluded ? "line-through" : ""}`}>{item.title}</h2>
            {item.summary && <p className="mt-2 text-xl">{item.summary}</p>}
            <ReadAloud text={`${item.title}. ${item.summary}`} />
            <div className="mt-4 grid grid-cols-3 gap-2">
              <form action={moveItem.bind(null, token, item.id, -1)}>
                <button disabled={idx === 0} className="btn-secondary w-full min-h-14 text-lg">
                  ▲ 앞으로
                </button>
              </form>
              <form action={moveItem.bind(null, token, item.id, 1)}>
                <button disabled={idx === items.length - 1} className="btn-secondary w-full min-h-14 text-lg">
                  ▼ 뒤로
                </button>
              </form>
              <form action={toggleItem.bind(null, token, item.id)}>
                <button className="btn-secondary w-full min-h-14 text-lg">{item.excluded ? "다시 넣기" : "빼기"}</button>
              </form>
            </div>
          </li>
        ))}
      </ol>

      <section className="card">
        <form action={confirmPlan.bind(null, token)}>
          <button disabled={!kept} className="btn-primary w-full">
            이 이야기로 시작하기
          </button>
        </form>
        {!kept && <p className="mt-2 text-lg text-amber-800">이야기를 하나 이상 남겨 주세요.</p>}
        <details className="mt-4">
          <summary className="cursor-pointer text-lg font-semibold text-teal-800">방향을 바꾸고 싶어요</summary>
          <form action={requestPlanChange.bind(null, token)} className="mt-3 space-y-3">
            <textarea
              name="change"
              rows={3}
              required
              aria-label="바꾸고 싶은 것"
              className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none"
              placeholder="어떻게 바꾸고 싶으신지 편하게 적어 주세요"
            />
            <button className="btn-secondary w-full">이렇게 다시 만들어 주세요</button>
          </form>
        </details>
      </section>
    </div>
  );
}

/** Stage 3: pick a story group and tell more / show more for it. */
export async function Collect(props: { token: string; projectId: string; group?: string; showHint?: string }) {
  const { token, projectId } = props;
  const plan = await db.plan.findFirst({
    where: { projectId, status: "confirmed" },
    orderBy: { version: "desc" },
    include: { items: { where: { excluded: false }, orderBy: { order: "asc" } } },
  });
  if (!plan) return <Waiting title="잠시만요" body="기획서를 다시 확인하고 있어요." />;

  const [tellings, showings] = await Promise.all([
    db.telling.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    db.showing.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
  ]);
  const belongs = (itemId: string, src: unknown, own: string | null, id: string) =>
    own === itemId || (own === null && arr(src).includes(id));

  const selected = props.group === "new" ? "new" : plan.items.find((i) => i.id === props.group);

  if (!selected) {
    const intro =
      "이제 이야기마다 더 들려주시거나 사진을 보여 주세요. 하고 싶은 것만 하셔도 됩니다. 다 하시면 맨 아래 ‘다 들려드렸어요’를 눌러 주세요.";
    return (
      <div className="space-y-5">
        <div className="card bg-teal-50 ring-teal-100">
          <p className="text-base font-semibold text-teal-800">{plan.chosenTitle}</p>
          <p className="mt-1 text-xl">{intro}</p>
          <ReadAloud text={intro} />
        </div>
        <ol className="space-y-4">
          {plan.items.map((item, idx) => {
            const nT = tellings.filter((t) => belongs(item.id, item.sourceTellings, t.planItemId, t.id)).length;
            const nS = showings.filter((s) => belongs(item.id, item.sourceShowings, s.planItemId, s.id)).length;
            return (
              <li key={item.id} className="card">
                <p className="text-base font-semibold text-teal-800">이야기 {idx + 1}</p>
                <h2 className="text-2xl font-bold">{item.title}</h2>
                <p className="mt-1 text-lg text-stone-600">
                  들려주신 이야기 {nT} · 사진·영상 {nS}
                </p>
                {arr(item.moreToHear).length > 0 && (
                  <ul className="mt-3 space-y-1 text-lg text-stone-700">
                    {arr(item.moreToHear).map((m) => (
                      <li key={m}>• {m}</li>
                    ))}
                  </ul>
                )}
                <Link href={`?g=${item.id}`} className="btn-primary mt-4 w-full">
                  이 이야기 더 들려주기
                </Link>
              </li>
            );
          })}
        </ol>
        <Link href="?g=new" className="btn-secondary w-full">
          여기에 없는 이야기 들려주기
        </Link>
        <form action={finishCollecting.bind(null, token)}>
          <button className="btn-secondary w-full">다 들려드렸어요</button>
        </form>
      </div>
    );
  }

  const item = selected === "new" ? null : selected;
  const myTellings = tellings.filter((t) =>
    item ? belongs(item.id, item.sourceTellings, t.planItemId, t.id) : false,
  );
  const myShowings = showings.filter((s) =>
    item ? belongs(item.id, item.sourceShowings, s.planItemId, s.id) : false,
  );
  const lastTelling = tellings.filter((t) => (item ? t.planItemId === item.id : false)).at(-1);
  const lastAck = lastTelling
    ? await db.guideMessage.findFirst({
        where: { projectId, kind: "ack", createdAt: { gte: lastTelling.createdAt } },
        orderBy: { createdAt: "desc" },
      })
    : null;
  const prompt = item
    ? `‘${item.title}’ 이야기를 더 들려주세요.`
    : "기획서에 없는 이야기도 괜찮아요. 편하게 들려주세요.";

  return (
    <div className="space-y-5">
      <Link href="?" className="link text-lg">
        ← 이야기 목록으로
      </Link>
      <div className="card bg-teal-50 ring-teal-100">
        <p className="text-xl font-semibold">{prompt}</p>
        <ReadAloud text={prompt} />
        {item && arr(item.moreToHear).length > 0 && (
          <ul className="mt-3 space-y-1 text-lg text-stone-700">
            {arr(item.moreToHear).map((m) => (
              <li key={m}>• {m}</li>
            ))}
          </ul>
        )}
        {item && arr(item.niceToShow).length > 0 && (
          <p className="mt-3 text-lg text-stone-700">있으면 좋은 사진: {arr(item.niceToShow).join(", ")}</p>
        )}
      </div>

      {(myTellings.length > 0 || myShowings.length > 0) && (
        <section className="rounded-3xl bg-stone-100 p-5">
          <h2 className="text-lg font-bold text-stone-700">이 이야기에 담길 것</h2>
          <ul className="mt-2 space-y-2 text-lg">
            {myTellings.map((t) => (
              <li key={t.id} className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
                {t.text ? t.text.slice(0, 140) + (t.text.length > 140 ? "…" : "") : "말씀하신 목소리"}
              </li>
            ))}
            {myShowings.length > 0 && <li className="text-stone-600">사진·영상 {myShowings.length}개</li>}
          </ul>
        </section>
      )}

      {lastAck && <p className="card text-xl">{lastAck.text}</p>}

      <TellPanel
        token={token}
        tell={tell.bind(null, token)}
        askCard={askCard.bind(null, token)}
        showHint={props.showHint}
        planItemId={item?.id}
      />
    </div>
  );
}
