import Link from "next/link";
import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell, Waiting, type Back } from "@/components/v9/Shell";
import { PlayButton } from "@/components/v9/Senior";
import { KeepShare } from "@/components/v9/KeepShare";
import { ConfirmButton, Submit } from "@/components/v9/Client";
import { AutoRefresh, Recorder } from "@/components/v9/Recorder";
import { readingText, storySeconds } from "@/lib/story";
import { familyLinkFor, familyUrl } from "@/lib/keep/family";
import { nextPartNo, seriesRoot } from "@/lib/keep/series";
import { KEEP_STORY_MAX_SEC, KEEP_TAKE_MAX_SEC, KEPT, showDay } from "@/lib/keep/rules";
import { keepOpen } from "@/lib/keep/story";
import { backTelling, backUnclear, dropLastStory, tryAgain } from "../v9actions";
import { keepDoneTelling, keepNextPart, keepSaveText } from "../keepActions";
import { TextStage } from "./TextReview";
import { EditText } from "./EditText";
import { serviceOf, serviceTag } from "@/lib/services";
import { asVideoChoice } from "@/lib/keep/choose";
import { videoEntry, videoPath } from "@/lib/keep/pick";
import { keepVideoState } from "@/lib/keep/toVideo";
import { isPilotFree } from "@/lib/customer";
import { KeepVideoButtons, KeepVideoPick } from "@/app/keep/KeepVideoButtons";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

const spoken = (sec: number | null) => {
  if (!sec) return "";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m ? `${m}분 ` : ""}${s || !m ? `${s}초` : ""}`.trim();
};

/**
 * 말씀만 하세요 (keep): the screens of the fourth service. No step map, no prices, no payment words (it is free).
 * The recording screen, the waiting and unclear-words screens, the text check, and "간직했어요".
 */
export async function V9Keep({ token, found }: { token: string; found: Found; sp: Record<string, string | string[] | undefined> }) {
  const { project, participant } = found;
  const who = `${participant.name && participant.name !== "고객" ? `${participant.name}님의` : "나의"} 이야기`;

  const status = project.status;
  // told for a video picked first: until it is kept, the screens carry that video's name and colour (Tim 2026-12-16)
  const want = asVideoChoice(project.wantVideo);
  const tag = serviceTag(want && status !== KEPT ? { service: want } : project);
  if (status !== "telling") {
    const frame = (children: React.ReactNode, back: Back = "/keep") => (
      <Shell who={who} service={tag} back={back}>
        {children}
      </Shell>
    );

    // [다 했어요] was pressed: the words are being written down (the screen moves on by itself)
    if (status === "hearing" || status === "own_making") {
      return frame(
        <>
          <AutoRefresh every={4000} />
          <Waiting title="말씀을 글로 옮기고 있어요" body="1분쯤 걸려요. 다 되면 화면이 저절로 바뀌어요.">
            {/* 시니어 UI 1단계 (Tim 2026-12-18): not a dead end — the way back when the screen was closed */}
            <Link className="k-btn k-white" href="/keep" style={{ marginTop: 18 }}>
              내 이야기 보관함으로
            </Link>
          </Waiting>
        </>,
      );
    }
    if (status === "hearing_failed") {
      return frame(
        <>
          <Waiting icon="🙏" title="글로 옮기다 문제가 생겼어요" body="말씀은 그대로 저장돼 있어요. [다시 해 보기]를 눌러 주세요. 그래도 안 되면 담당자가 고쳐서 알려 드려요." />
          <form action={tryAgain.bind(null, token)} style={{ marginTop: 18 }}>
            <Submit className="k-btn k-primary">다시 해 보기</Submit>
          </form>
        </>,
      );
    }
    // what was not heard: the same check card the video services use
    if (status === "unclear") {
      return <TextStage token={token} found={found} frame={(children) => frame(children, backUnclear.bind(null, token))} />;
    }
    if (status === "own_review") {
      const own = await readingText(project.id);
      if (!own)
        return frame(
          <>
            <AutoRefresh every={4000} />
            <Waiting title="말씀을 글로 옮기고 있어요" body="1분쯤 걸려요. 다 되면 화면이 저절로 바뀌어요.">
              <Link className="k-btn k-white" href="/keep" style={{ marginTop: 18 }}>
                내 이야기 보관함으로
              </Link>
            </Waiting>
          </>,
        );
      return frame(
        <>
          <h1>말씀하신 이야기예요</h1>
          <EditText
            title={own.title}
            initial={own.paragraphs.map((p) => p.text).join("\n\n")}
            choices={[{ label: "이대로 간직하기", action: keepSaveText.bind(null, token), primary: true }]}
          />
        </>,
        backTelling.bind(null, token),
      );
    }
    if (status === KEPT) {
      const title = (await db.draft.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" }, select: { title: true } }))?.title.trim();
      // known while drawing: the share sheet must open inside the tap
      const link = project.accountId ? familyUrl(await familyLinkFor(project.accountId)) : null;
      const partNo = project.keepPart ?? 1;
      const root = seriesRoot(project);
      // another story being told: no 이어서 말하기 (startNextPart would refuse; that story is finished first)
      const next = project.accountId && !(await keepOpen(project.accountId)).some((x) => !x.empty) ? await nextPartNo(project.accountId, root) : null;
      const videoState = project.accountId ? await keepVideoState(project.accountId, project.id) : null;
      // the video the customer picked first (/video): its button comes first, unless that video was already made from this part
      const wanted = asVideoChoice(project.wantVideo);
      const wantedBtn =
        wanted && videoState?.ok && !videoState.videos.some((v) => v.service === wanted) ? `${serviceOf(wanted)!.name} 만들기` : null;
      const hasMore = project.keepPart != null || (await db.project.count({ where: { keepSeriesId: project.id } })) > 0;
      return frame(
        <>
          <h1>간직했어요</h1>
          {title && <p className="k-lead">‘{title}’</p>}
          {hasMore && <p className="k-mute">{partNo}편</p>}
          {wanted && wantedBtn && <KeepVideoPick keptId={project.id} service={wanted} label={wantedBtn} />}
          <div className="k-stack" style={{ marginTop: 16 }}>
            <a className={`k-btn ${wantedBtn ? "k-white" : "k-primary"}`} href="/keep">내 이야기 보관함</a>
            {next && (
              <form action={keepNextPart.bind(null, token)}>
                <Submit className="k-btn k-white">이어서 말하기 ({next}편)</Submit>
              </form>
            )}
            {link ? <KeepShare url={link} className="k-btn k-white" /> : <a className="k-btn k-white" href="/keep">가족에게 보내기</a>}
            <a className="k-btn k-white" href="/api/keep/start">다른 이야기 하기</a>
          </div>
          {videoState && <KeepVideoButtons keptId={project.id} state={videoState} pilot={await isPilotFree(project.accountId)} />}
        </>,
      );
    }
    return frame(
      <>
        <h1>잠시만 기다려 주세요</h1>
        <p className="k-mute">곧 이어서 보여 드릴게요.</p>
        <AutoRefresh />
      </>,
    );
  }

  const [all, used, lastEvent] = await Promise.all([
    db.telling.findMany({ where: { projectId: project.id, part: "story", excluded: false }, orderBy: { createdAt: "asc" } }),
    storySeconds(project.id),
    db.event.findFirst({ where: { projectId: project.id, type: { in: ["hearing_empty", "telling", "voice", "story_telling"] } }, orderBy: { createdAt: "desc" }, select: { type: true } }),
  ]);
  const last = all.at(-1);
  // the last [다 했어요] found no words in the recording
  const heardNothing = lastEvent?.type === "hearing_empty";
  const left = KEEP_STORY_MAX_SEC - used;
  const perTake = Math.min(KEEP_TAKE_MAX_SEC, left);

  // come from [만들기] of a video: back to its list, or to the first page when there is no list (it would only lead here again)
  const entry = want && project.accountId ? await videoEntry(project.accountId, want) : null;
  const back = !want || !entry ? "/keep" : entry === videoPath(want) ? entry : "/?home=1";

  return (
    // 시니어 UI 2단계 (검토 U6): [다 했어요] is pinned to the bottom of the screen
    <Shell
      who={who}
      service={tag}
      back={back}
      foot={
        last ? (
          <form action={keepDoneTelling.bind(null, token)}>
            <Submit className="k-btn k-next">다 했어요</Submit>
          </form>
        ) : undefined
      }
    >
      <h1>말씀해 주세요</h1>
      {/* Tim 2026-12-18: [시작하기] goes on with the story being told; an earlier day's recordings on a page that
          looks like the start read as "a recording made by itself" — so the page says whose recordings they are */}
      {last && showDay(all[0].createdAt) !== showDay(new Date()) ? (
        <p>
          {showDay(all[0].createdAt)}에 시작하신 이야기예요. 이어서 말씀하시면 돼요.
        </p>
      ) : (
        <p>{want ? "이 이야기로 영상을 만들어요." : "어떤 이야기든 좋아요. 편하게 말씀하세요."}</p>
      )}
      {heardNothing && <p className="k-warn">소리가 들리지 않았어요. 다시 말씀해 주세요.</p>}
      {left > 0 ? (
        <div className="k-say">
          <Recorder token={token} part="story" maxSec={perTake} autoSend via="keep" label={last ? "이어서 녹음" : "녹음 시작"} />
          <p className="k-mute k-small" style={{ textAlign: "center" }}>{project.keepPart ? `${project.keepPart}편 · 10분까지` : "한 편에 10분까지"}</p>
        </div>
      ) : (
        <p className="k-warn">10분이 다 됐어요. 아래 [다 했어요]를 누르고 간직하신 뒤, 같은 제목으로 이어서 말씀하실 수 있어요.</p>
      )}
      {last && (
        <section className="k-sofar" aria-label="녹음한 조각">
          <ol className="k-sofar-list">
            {all.map((t, i) => (
              <li key={t.id}>
                <span className="k-sofar-n">{i + 1}</span>
                <div className="k-sofar-b">
                  <span className="k-mute k-small">{spoken(t.durationSec)}</span>
                  <PlayButton src={`/api/file/voice/${t.id}?t=${encodeURIComponent(token)}`} label={`${i + 1}번째 녹음 듣기`} />
                  {t.id === last.id && (
                    <ConfirmButton
                      className="k-tlink"
                      label="지우기"
                      title="마지막 녹음을 지울까요?"
                      body="지운 녹음은 글로 옮기지 않아요. 그 앞의 녹음은 그대로 있어요."
                      yes="네, 지울게요"
                      action={dropLastStory.bind(null, token, last.id)}
                    />
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </Shell>
  );
}
