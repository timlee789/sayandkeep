import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { Opening, Shell } from "@/components/v9/Shell";
import { ConfirmButton, Submit } from "@/components/v9/Client";
import { Icon } from "@/components/v9/Icons";
import { db } from "@/lib/db";
import { canHide, currentAccountOnce, emptyDraft } from "@/lib/customer";
import { placeOf, type Place } from "@/lib/myList";
import { screenC } from "@/lib/talking";
import { serviceTag } from "@/lib/services";
import { KEEP, KEPT, notKeep } from "@/lib/keep/rules";
import { continueStory, hideMine, logout, newStory } from "../start/actions";

/**
 * 내 영상 — the account's one list (DEC-045).
 * Tim 2026-12-16 "너무 어수선하고 복잡합니다 … 심플하고 직관적인 UI": one thing to do at the top (if there is one), what we
 * are making, then the finished videos as pictures — the whole picture is the button. Saving the video and the YouTube words are on
 * the video's own page. Put-aside and canceled stories, and every [지우기], are in one fold at the bottom (lib/myList.ts places them).
 */
async function MyInner({ searchParams }: PageProps<"/my">) {
  const a = await currentAccountOnce();
  if (!a) redirect("/start?back=1");
  const refund = (await searchParams).refund === "1"; // back from Stripe, paid for a story erased meanwhile (lib/stripe.ts)
  const [all, waiting, keeps] = await Promise.all([
    // Tim 2026-12-12: a story the customer took off the list ([지우기]) is not shown
    db.project.findMany({ where: { accountId: a.id, hiddenAt: null, ...notKeep }, orderBy: { updatedAt: "desc" } }),
    db.payment.findFirst({ where: { accountId: a.id, status: "pending", method: "child", projectId: null } }),
    // the kept stories (이야기 저장하기) are not in this list; one row leads to their shelf
    db.project.findMany({ where: { accountId: a.id, service: KEEP, hiddenAt: null }, select: { status: true } }),
  ]);
  // DEC-039: stories chosen on the old first screen and not paid yet
  const chosen = new Set(
    (await db.event.findMany({ where: { type: "service_chosen", projectId: { in: all.filter((p) => !p.paidAt).map((p) => p.id) } }, select: { projectId: true } })).map((e) => e.projectId),
  );
  // Tim 2026-12-12: a story with nothing in it yet (a service picked, then back) is not a story to list
  const empty = new Set(
    (await Promise.all(all.filter((p) => !p.paidAt && !chosen.has(p.id)).map(async (p) => ((await emptyDraft(p.id)) ? p.id : null)))).filter(Boolean),
  );
  const items = all.filter((p) => !empty.has(p.id)).map((p) => ({ p, at: placeOf(p, { chosen: chosen.has(p.id), photos: screenC(p) }) }));
  const of = (g: Place["group"]) => items.filter((x) => x.at.group === g);
  // what came out and waits to be seen goes first, a story half told last
  const rank = (p: (typeof all)[number]) => (!p.paidAt ? 2 : p.status.endsWith("_review") ? 0 : 1);
  const you = of("you").sort((x, y) => rank(x.p) - rank(y.p));
  const making = of("making");
  const done = of("done").sort((x, y) => +(y.p.deliveredAt ?? y.p.updatedAt) - +(x.p.deliveredAt ?? x.p.updatedAt));
  const rest = of("rest");
  const erasable = items.filter((x) => x.at.group !== "rest" && x.at.group !== "done" && canHide(x.p));
  const pictures = await picturesOf(done.map((x) => x.p.id));

  const [first, ...more] = you;
  const keptN = keeps.filter((k) => k.status === KEPT).length;
  return (
    <Shell
      who="내 영상"
      mine
      back="/?home=1"
      foot={
        <form action={newStory}>
          <Submit className={`k-btn ${first ? "k-white" : "k-primary"}`}>+ 새 영상 만들기</Submit>
        </form>
      }
    >
      {refund && <p className="k-note">지우신 이야기의 결제가 들어왔어요. 영상은 만들지 않아요. 저희가 확인하고 돌려 드릴게요.</p>}
      {waiting && <p className="k-note">자녀분께 결제를 부탁하셨어요. 자녀분이 내시면 여기에 이야기가 생겨요.</p>}
      {!items.length && <p className="mv-none">아직 만든 영상이 없어요.</p>}

      {first && (
        <section className="mv-now" data-svc={serviceTag(first.p)?.id}>
          <p>{first.at.line}</p>
          <h2>{first.p.topic ?? "새 이야기"}</h2>
          <form action={continueStory.bind(null, first.p.id)}>
            <Submit>{first.at.label}</Submit>
          </form>
        </section>
      )}

      {more.length + making.length > 0 && (
        <section className="mv-sec">
          <h2>만드는 영상</h2>
          <ul className="mv-rows">
            {[...more, ...making].map(({ p, at }) => (
              <li key={p.id}>
                <form action={continueStory.bind(null, p.id)}>
                  <Submit className="mv-row">
                    <span>
                      <b>{p.topic ?? "새 이야기"}</b>
                      <span className={at.group === "you" ? "mv-yours" : undefined}>{at.line}</span>
                    </span>
                    <Icon name="chev" />
                  </Submit>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      {done.length > 0 && (
        <section className="mv-sec">
          <h2>완성된 영상</h2>
          <ul className="mv-album">
            {done.map(({ p }) => (
              <li key={p.id}>
                <form action={continueStory.bind(null, p.id)}>
                  <Submit className="mv-film">
                    <Picture src={pictures.get(p.id)} svc={serviceTag(p)?.id} />
                    <b>{p.topic ?? "내 영상"}</b>
                  </Submit>
                </form>
              </li>
            ))}
          </ul>
          <p className="k-mute">완성한 날부터 1년 동안 보관해요.</p>
        </section>
      )}

      {keeps.length > 0 && (
        <a className="mv-row mv-keep" href="/keep">
          <span>
            <b>내 이야기 보관함</b>
            <span>{keptN ? `말로 남긴 이야기 ${keptN}개` : "하시던 이야기가 있어요"}</span>
          </span>
          <Icon name="chev" />
        </a>
      )}

      {rest.length + erasable.length > 0 && (
        <details className="mv-rest">
          <summary>{rest.length ? "쉬는 이야기 · 지우기" : "이야기 지우기"}</summary>
          <ul>
            {[...rest, ...erasable].map(({ p, at }) => (
              <li key={p.id}>
                <span>
                  <b>{p.topic ?? "새 이야기"}</b>
                  <span>{at.line}</span>
                </span>
                {at.group === "rest" && !p.canceledAt && (
                  <form action={continueStory.bind(null, p.id)}>
                    <button className="k-tlink">열기</button>
                  </form>
                )}
                {canHide(p) && <Erase id={p.id} />}
              </li>
            ))}
          </ul>
        </details>
      )}

      <form action={logout} className="mv-out">
        <button className="k-link">이 휴대폰에서 나가기</button>
      </form>
    </Shell>
  );
}

export default function My(props: PageProps<"/my">) {
  return (
    <Suspense fallback={<Opening />}>
      <MyInner {...props} />
    </Suspense>
  );
}

/** A finished video's picture: its YouTube thumbnail, or the first shot of an edit. */
async function picturesOf(ids: string[]) {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const [packs, plans] = await Promise.all([
    db.youtubePack.findMany({ where: { projectId: { in: ids } }, select: { projectId: true, thumbs: true } }),
    db.editPlan.findMany({ where: { projectId: { in: ids }, status: { not: "replaced" } }, orderBy: { version: "asc" }, select: { id: true, projectId: true, thumbs: true } }),
  ]);
  for (const e of plans) {
    const shot = Array.isArray(e.thumbs) ? (e.thumbs as { shot?: string }[])[0]?.shot : undefined;
    if (shot) out.set(e.projectId, `/api/file/editthumb/${e.id}~${encodeURIComponent(shot)}`);
  }
  for (const y of packs) if (Array.isArray(y.thumbs) && y.thumbs.length) out.set(y.projectId, `/api/file/thumb/${y.projectId}-0`);
  return out;
}

function Picture({ src, svc }: { src?: string; svc?: string }): ReactNode {
  return (
    <span className="mv-pic" data-svc={svc}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src && <img src={src} alt="" loading="lazy" />}
      <span className="mv-play" aria-hidden>
        <svg viewBox="0 0 24 24">
          <path d="M8 5l11 7-11 7z" />
        </svg>
      </span>
    </span>
  );
}

/** Tim 2026-12-12: [지우기] — only a story not paid for, or canceled. Asks once; then the story is really deleted (erase.ts). */
function Erase({ id }: { id: string }) {
  return (
    <ConfirmButton
      className="k-tlink"
      label="지우기"
      title="이 이야기를 지울까요?"
      body="녹음과 글이 모두 지워져요. 지우면 되살릴 수 없어요."
      yes="네, 지울게요"
      no="그대로 둘게요"
      action={hideMine.bind(null, id)}
    />
  );
}
