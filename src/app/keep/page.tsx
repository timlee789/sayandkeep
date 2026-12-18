import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Opening, Shell } from "@/components/v9/Shell";
import { KeepShare } from "@/components/v9/KeepShare";
import { ConfirmButton, SheetButton, Submit } from "@/components/v9/Client";
import { currentAccountOnce } from "@/lib/customer";
import { keepTitles, type KeepItem, type KeepTitle } from "@/lib/keep/access";
import { familyLinkFor, familyUrl } from "@/lib/keep/family";
import { KEEP, KEPT, keptMeta } from "@/lib/keep/rules";
import { keepOpen, keepUsage } from "@/lib/keep/story";
import { nextPartNo } from "@/lib/keep/series";
import { keepVideoState, videosMadeFrom } from "@/lib/keep/toVideo";
import { hideKeep, keepNextPartById, renameKeepForm, renewFamily, setFamilyHidden } from "./actions";
import { KeepFold, KeepPartSection, KeepStoryCard, KeepTitleCard } from "./KeepStoryCard";
import { KeepVideoButtons, KeepVideoLinks } from "./KeepVideoButtons";
import { serviceTag } from "@/lib/services";

/** 내 이야기 보관함 (설계서 4.5): the owner's kept stories. Login needed. */

async function KeepInner({ full }: { full: boolean }) {
  const a = await currentAccountOnce();
  if (!a) redirect("/start");
  // the family address is made while the page is drawn: the share sheet must open inside the tap, with no waiting before it
  const [titles, usage, all, code] = await Promise.all([keepTitles(a.id, { forFamily: false }), keepUsage(a.id), keepOpen(a.id), familyLinkFor(a.id)]);
  const link = familyUrl(code);
  // a story begun with nothing recorded is not one in progress (Tim 2026-12-16); an empty 2편/3편 still shows in its title
  const open = all.filter((x) => !x.empty || x.part);
  const isOpen = (id: string) => open.some((o) => o.id === id);
  // a title is on the shelf once a part of it is kept; the part being told shows inside its title
  const shown = titles
    .map((t) => ({ ...t, parts: t.parts.filter((x) => x.status === KEPT || isOpen(x.id)) }))
    .filter((t) => t.parts.some((x) => x.status === KEPT));
  const alone = open.filter((o) => !shown.some((t) => t.parts.some((x) => x.id === o.id)));
  return (
    <Shell who="내 이야기 보관함" back="/my" service={serviceTag({ service: KEEP })}>
      <h1>내 이야기 보관함</h1>
      {/* 시니어 UI 2단계 (검토 보관함): "이번 달 6 / 10" said what is left in words; 가족에게 보내기 — what people most want — first */}
      <p className="k-mute" style={{ margin: "0 0 12px" }}>
        {usage.used < usage.limit ? `이번 달에 이야기 ${usage.limit - usage.used}개를 더 간직할 수 있어요.` : "이번 달에 간직할 수 있는 이야기를 다 쓰셨어요."}
      </p>
      {shown.length > 0 && <KeepShare url={link} className="k-btn k-white" />}
      {full && <p className="k-warn">이번 달은 {usage.limit}개를 다 쓰셨어요. 다음 달 1일에 다시 하실 수 있어요.</p>}
      {alone.map((o) => (
        <GoOn key={o.id} id={o.id} counted note={alone.length > 1 ? keptMeta({ keptAt: o.begun, seconds: o.seconds }) : undefined} />
      ))}
      {shown.map((t) => (
        <Title key={t.rootId} t={t} accountId={a.id} busy={open.some((o) => !o.empty)} pilot={Boolean(a.pilotFree)} />
      ))}
      {!shown.length && !open.length && <p className="k-mute" style={{ marginTop: 12 }}>아직 간직한 이야기가 없어요.</p>}
      {shown.length > 0 && (
        <a className="k-btn k-white" href="/api/keep/book" style={{ marginTop: 16 }}>
          모든 이야기를 한 권으로 받기 (PDF)
        </a>
      )}
      <div className="k-stack" style={{ marginTop: 12, alignItems: "stretch" }}>
        {!shown.length && <KeepShare url={link} />}
        <details style={{ alignSelf: "flex-start" }}>
          <summary className="k-tlink">가족 링크</summary>
          <p className="k-mute k-small" style={{ wordBreak: "break-all", userSelect: "all" }}>{link}</p>
          <ConfirmButton
            className="k-tlink"
            label="링크 새로 만들기"
            title="링크를 새로 만들까요?"
            body="지금 링크는 더 이상 열리지 않아요. 새 링크를 다시 보내셔야 해요."
            yes="네, 새로 만들게요"
            no="그대로 둘게요"
            action={renewFamily}
          />
        </details>
      </div>
      <p className="k-mute" style={{ textAlign: "center", marginTop: 18 }}>언제든 녹음과 글을 받으실 수 있어요.</p>
    </Shell>
  );
}

/** The story being told: back to its recording screen, or erase it. `counted`: a story of its own (a later part is not counted in the month). */
function GoOn({ id, counted = false, note }: { id: string; counted?: boolean; note?: string }) {
  // 시니어 UI 2단계 (검토 U7): which recording it is, [이어서 하기], and 지우기 behind [⋯] (it sat red under the button)
  return (
    <div className="k-goon">
      <p className="k-goon-t">
        <b>하던 녹음</b>
        {note && <span className="k-mute"> · {note}</span>}
      </p>
      <div className="k-goon-row">
        <a className="k-btn k-primary" href={`/api/keep/start?id=${id}`}>
          이어서 하기
        </a>
        <SheetButton label={<><span aria-hidden>⋯</span><span className="k-sr">더 보기</span></>} className="k-btn k-white k-morebtn k-morebtn-sq">
          <h3>하던 녹음{note && ` · ${note}`}</h3>
          <GoOnErase id={id} counted={counted} />
        </SheetButton>
      </div>
    </div>
  );
}

function GoOnErase({ id, counted }: { id: string; counted: boolean }) {
  return (
    <>
      <ConfirmButton
        className="k-btn k-white k-erase"
        label="하던 녹음 지우기"
        title="하던 녹음을 지울까요?"
        body={`지금까지 하신 말씀이 모두 지워져요. 지우면 되살릴 수 없어요.${counted ? " 이번 달 이야기 수에는 그대로 세어요." : ""}`}
        yes="네, 지울게요"
        no="그대로 둘게요"
        action={hideKeep.bind(null, id)}
      />
    </>
  );
}

const flagOf = (x: KeepItem) => (x.familyHidden ? "가족에게 안 보여요" : undefined);
const keptOf = (x: KeepItem) => ({ pieces: x.tellings.map((t) => `/api/keep/file/voice/${t.id}`), pdf: `/api/keep/file/pdf/${x.id}`, paragraphs: x.paragraphs });

/**
 * One title: with one part it looks as a story always did (plus 영상으로 만들기 and 이어서 말하기); with more, each part under
 * "1편", "2편"… with its own rows, the name once for the whole title.
 */
async function Title({ t, accountId, busy, pilot }: { t: KeepTitle; accountId: string; busy: boolean; pilot: boolean }) {
  const kept = t.parts.filter((x) => x.status === KEPT);
  // busy: a story is being told — no 이어서 말하기 anywhere (startNextPart refuses another title's; this title's own open part has no next)
  const [next, videos] = await Promise.all([busy ? null : nextPartNo(accountId, t.rootId), Promise.all(kept.map((x) => keepVideoState(accountId, x.id)))]);
  const videoOf = new Map(kept.map((x, i) => [x.id, videos[i]]));
  // any part shown: renameKeep and startNextPart find the whole title from it
  const anyId = t.parts[0].id;
  const nextForm = next && (
    <form action={keepNextPartById.bind(null, kept.at(-1)?.id ?? anyId)} className="k-kcard-next">
      <Submit className="k-btn k-white">이어서 말하기 ({next}편)</Submit>
    </form>
  );
  if (t.parts.length === 1) {
    const x = t.parts[0];
    return (
      <KeepStoryCard title={x.title} meta={keptMeta(x)} flag={flagOf(x)} {...keptOf(x)} owner>
        <PartRows x={x} video={videoOf.get(x.id)} pilot={pilot} />
        <KeepFold title="바꾸기">
          <Rename id={x.id} title={x.title} />
          <PartChanges x={x} />
        </KeepFold>
        {nextForm}
        <PartErase x={x} one accountId={accountId} />
      </KeepStoryCard>
    );
  }
  return (
    <KeepTitleCard title={t.title}>
      {t.parts.map((x) =>
        x.status === KEPT ? (
          <KeepPartSection key={x.id} no={x.part} meta={keptMeta(x)} flag={flagOf(x)} kept={keptOf(x)} owner>
            <PartRows x={x} video={videoOf.get(x.id)} pilot={pilot} />
            <KeepFold title="바꾸기">
              <PartChanges x={x} />
            </KeepFold>
            <PartErase x={x} one={false} accountId={accountId} />
          </KeepPartSection>
        ) : (
          <KeepPartSection key={x.id} no={x.part}>
            <GoOn id={x.id} />
          </KeepPartSection>
        ),
      )}
      {nextForm}
      <KeepFold title="제목 바꾸기">
        <Rename id={anyId} title={t.title} />
      </KeepFold>
    </KeepTitleCard>
  );
}

/** 녹음 조각 받기 and 영상으로 만들기 of one kept part. */
function PartRows({ x, video, pilot }: { x: KeepItem; video: Awaited<ReturnType<typeof keepVideoState>> | undefined; pilot: boolean }) {
  return (
    <>
      {x.tellings.length > 0 && (
        <KeepFold title="녹음 파일 받기" note={`${x.tellings.length}개`}>
          <div className="k-kcard-grid">
            {x.tellings.map((t, i) => (
              <a key={t.id} className="k-btn k-white" href={`/api/keep/file/voice/${t.id}?dl=1`}>
                {i + 1}번째 녹음
              </a>
            ))}
          </div>
        </KeepFold>
      )}
      {video && !video.ok && video.reason === "long" && <p className="k-mute k-kcard-note">10분이 넘는 이야기는 영상으로 만들 수 없어요.</p>}
      {video?.ok && (
        <>
          {video.videos.length > 0 && (
            <div className="k-kcard-vids">
              <KeepVideoLinks videos={video.videos} />
            </div>
          )}
          <KeepFold title="영상으로 만들기">
            <KeepVideoButtons keptId={x.id} state={video} inFold pilot={pilot} />
          </KeepFold>
        </>
      )}
    </>
  );
}

/** The 제목 form: renames every part of the title. */
function Rename({ id, title }: { id: string; title: string }) {
  return (
    <form action={renameKeepForm.bind(null, id)} className="k-kcard-rename">
      <label className="k-kcard-label" htmlFor={`title-${id}`}>
        제목
      </label>
      <div>
        <input id={`title-${id}`} className="k-input k-input-left" name="title" defaultValue={title} maxLength={60} />
        <Submit className="k-btn k-white">저장</Submit>
      </div>
    </form>
  );
}

/** 글 고치기, 가족에게 보이기/안 보이기 of one part. */
function PartChanges({ x }: { x: KeepItem }) {
  return (
    <div className="k-kcard-grid">
      <a className="k-btn k-white" href={`/keep/${x.id}/edit`}>
        글 고치기
      </a>
      <form action={setFamilyHidden.bind(null, x.id, !x.familyHidden)}>
        <button className="k-btn k-white">{x.familyHidden ? "가족에게 보이기" : "가족에게 안 보이기"}</button>
      </form>
    </div>
  );
}

/**
 * [지우기] of one part, in sight at the end of its card (Tim 2026-12-16: it was inside a fold and nobody found it).
 * `one`: the title has this part only (worded as a whole story).
 */
async function PartErase({ x, one, accountId }: { x: KeepItem; one: boolean; accountId: string }) {
  const made = await videosMadeFrom(accountId, x.id);
  return (
    <ConfirmButton
      className="k-btn k-white k-erase"
      label={one ? "이 이야기 지우기" : `${x.part}편 지우기`}
      title={one ? "이 이야기를 지울까요?" : `${x.part}편을 지울까요?`}
      body={`녹음과 글이 모두 지워져요. 지우면 되살릴 수 없어요.${one || x.part === 1 ? " 이번 달 이야기 수에는 그대로 세어요." : ""}${made.unpaid ? " 결제하지 않은 영상도 함께 지워져요." : ""}${made.paid ? " 결제하신 영상은 그대로 남아요." : ""}`}
      yes="네, 지울게요"
      no="그대로 둘게요"
      action={hideKeep.bind(null, x.id)}
    />
  );
}

/** the 영상 만들기 action copies recordings and can take up to ~3 minutes */
export const maxDuration = 300;

export default function KeepPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<Opening />}>
      <Full searchParams={searchParams} />
    </Suspense>
  );
}

async function Full({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  return <KeepInner full={sp.full === "1"} />;
}
