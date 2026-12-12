import { db } from "@/lib/db";
import { Icon } from "@/components/v9/Icons";
import { redirect } from "next/navigation";
import type { resolveToken } from "@/lib/access";
import { Shell, Waiting, type Back } from "@/components/v9/Shell";
import { stepOf } from "@/lib/status";
import { ConfirmButton, SheetButton, Submit } from "@/components/v9/Client";
import { AutoRefresh, Recorder } from "@/components/v9/Recorder";
import { numbered, openFixes, readSeconds, readingText, RECORD_MAX_SEC, RECORD_NOTICE_SEC, showMinutes, storySeconds } from "@/lib/story";
import { backFixes, backOwn, backTelling, backTopic, backUnclear, doneTelling, dropLastStory, pickNarrator, pickTeller, sayTopicAgain, tryAgain, useOwnWords, usePolished, useTopic, writeStory, writeTopic, askPolish } from "../v9actions";
import { KeepText } from "@/components/v9/Keep";
import { FixCard, OpinionArea, PhotoUpload, UnclearCard } from "./Parts";
import { ScenesStage, VideoStage } from "./Later";
import { LookStage, MakingWait } from "./Look";
import { ReadingStage } from "./Reading";
import { DeliveredStage, PicturesStage } from "./Pictures";
import { PhotosStage } from "./Photos";
import { screenC } from "@/lib/talking";
import { EditText } from "./EditText";
import { V9Clips } from "./Clips";
import { LOOK_STATUSES, MAKING_STATUSES } from "@/lib/look";
import { asKind, scriptPrice, type VideoKind } from "@/lib/price";
import { NARRATOR, ONE_STEP_MAX_SEC, oneStep } from "@/lib/oneStep";
import { voiceFile, voiceOf } from "@/lib/voices";
import { dollars } from "@/lib/customer";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

const WAIT: Record<string, [string, string]> = {
  hearing: ["말씀을 글로 옮기고 있어요", "1분쯤 걸려요. 잘 안 들린 곳이 있으면 먼저 여쭤 볼게요."],
  own_making: ["말씀을 글로 정리하고 있어요", "1분쯤 걸려요."],
  polishing: ["말씀을 글로 다듬고 있어요", "2~3분쯤 걸려요. 말투는 그대로 두고 문장만 다듬어요."],
  fixing: ["말씀하신 곳을 찾고 있어요", "잠깐이면 돼요."],
  draft_tim_review: ["다듬은 글을 담당자가 한 번 읽어 보고 있어요", "다 되면 문자로 알려 드릴게요."],
  revision_tim: ["담당자가 말씀하신 것을 보고 있어요", "다 되면 문자로 알려 드릴게요."],
  scenario_generating: ["글을 영상 장면으로 나누고 있어요", "3분쯤 걸려요."],
  scenario_revising: ["말씀하신 장면을 고치고 있어요", "잠깐이면 돼요."],
  scenario_tim_review: ["담당자가 장면을 한 번 보고 있어요", "다 되면 문자로 알려 드릴게요."],
  scenario_revision_tim: ["담당자가 말씀하신 것을 보고 있어요", "다 되면 문자로 알려 드릴게요."],
  scenario_approved: ["장면마다 보여 줄 것을 준비하고 있어요", "잠깐이면 돼요."],
  scene_preparing: ["장면마다 보여 줄 것을 준비하고 있어요", "1분쯤 걸려요."],
  scene_plan_tim: ["담당자가 장면 계획을 보고 있어요", "다 되면 그림과 목소리를 만들기 시작해요."],
  assets_ready: ["영상을 엮을 준비가 다 됐어요", "담당자가 확인하고 영상으로 엮어요."],
  video_rendering: ["영상을 엮고 있어요", "몇 분 걸려요. 다 되면 보여 드릴게요."],
  video_tim_review: ["담당자가 영상을 먼저 보고 있어요", "다 되면 문자로 알려 드릴게요."],
  video_comment: ["담당자가 말씀하신 것을 보고 있어요", "고쳐서 다시 보여 드릴게요."],
  scenario_failed: ["담당자가 확인하고 있어요", "조금 늦어지고 있어요. 다 되면 알려 드릴게요."],
  video_failed: ["담당자가 확인하고 있어요", "조금 늦어지고 있어요. 다 되면 알려 드릴게요."],
};
const DECIDE7 = "정하시면 다음은 읽을 목소리와 영상 준비예요. 그 뒤에는 글을 바꿀 수 없어요.";
const AUTO = new Set(["hearing", "own_making", "polishing", "fixing", "scenario_generating", "scenario_revising", "scene_preparing", "scenario_approved", "video_rendering"]);

export async function V9Story({ token, found, sp }: { token: string; found: Found; sp: Record<string, string | string[] | undefined> }) {
  const { project, participant } = found;
  const who = `${participant.name && participant.name !== "고객" ? `${participant.name}님의` : "나의"} 이야기`;
  const status = project.status;
  const step = stepOf(status, Boolean(project.topic), project.making);
  // "‹ 이전": one step back where that makes sense, otherwise out to 내 이야기 (or the first page)
  const exit = project.accountId ? "/my" : "/";
  const BACK: Record<string, Back> = {
    unclear: backUnclear.bind(null, token),
    own_review: backTelling.bind(null, token),
    draft_customer_review: backOwn.bind(null, token),
    fix_review: backFixes.bind(null, token),
  };
  const v4 = project.making === "v4";
  const back: Back = status === "telling" ? (project.topic && !v4 ? backTopic.bind(null, token) : exit) : (BACK[status] ?? exit);
  const frame = (children: React.ReactNode, foot?: React.ReactNode) => (
    <Shell who={who} step={step} foot={foot} back={back} map={{ token, status, hasTopic: Boolean(project.topic), account: Boolean(project.accountId), making: project.making }}>
      {children}
    </Shell>
  );

  // DEC-039: canceled (and refunded) before the pictures started
  if (status === "canceled" || project.canceledAt) {
    return (
      <Shell who={who} back={exit}>
        <h1>취소했어요</h1>
        <p>내신 돈은 모두 돌려 드렸어요. 카드에 따라 며칠 걸릴 수 있어요.</p>
        <p className="k-mute">다른 이야기를 하고 싶으시면 언제든 새로 시작하세요.</p>
        <a className="k-btn k-primary" href="/new" style={{ marginTop: 16 }}>
          새 이야기 시작하기
        </a>
      </Shell>
    );
  }

  // DEC-045 Q3: an unpaid story put aside — by the customer, or 30 days without anything done. Kept, not deleted.
  if (project.stoppedAt && !project.paidAt) {
    const other = project.accountId
      ? await db.project.findFirst({
          where: { accountId: project.accountId, id: { not: project.id }, paidAt: null, canceledAt: null, stoppedAt: null, status: { notIn: ["canceled", "delivered", "done"] } },
          select: { topic: true },
        })
      : null;
    const { resumeStory } = await import("@/app/start/actions");
    return (
      <Shell who={who} back="/my">
        <h1>쉬고 있는 이야기예요</h1>
        <p>쓰시던 글은 그대로 있어요.</p>
        {other ? (
          <>
            <p className="k-mute">지금 쓰는 이야기({other.topic ?? "새 이야기"})가 있어요. 한 번에 한 이야기만 써요.</p>
            <form action={resumeStory.bind(null, project.id)} style={{ marginTop: 16 }}>
              <Submit className="k-btn k-primary">쓰는 이야기로 가기</Submit>
            </form>
          </>
        ) : (
          <form action={resumeStory.bind(null, project.id)} style={{ marginTop: 16 }}>
            <Submit className="k-btn k-primary">다시 이어서 하기</Submit>
          </form>
        )}
        <a className="k-btn k-white" href="/my" style={{ marginTop: 10 }}>
          영상 리스트
        </a>
      </Shell>
    );
  }

  // DEC-050 ③ 영상 편집: its own screens; paid after 몇 가지 물음, so before the pay-first check below
  if (project.videoKind === "clips") return <V9Clips token={token} found={found} />;

  // DEC-039: a story chosen on the first screen (or split off a long one) is paid before it goes on → back to the payment
  if (!project.paidAt && project.accountId) {
    const chosen = await db.event.findFirst({ where: { projectId: project.id, type: "service_chosen" }, select: { id: true } });
    if (chosen) {
      const pay = await db.payment.findFirst({ where: { projectId: project.id, kind: "story", status: "pending" }, orderBy: { createdAt: "desc" } });
      redirect(pay ? `/pay?id=${pay.id}` : "/new");
    }
  }

  // ① 이야기 · 주제 말하기 — older stories only. v4 (Tim 2026-12-04): one page; the AI names the topic from the story.
  if (status === "telling" && !project.topic && !v4) {
    const cand = await db.scopeItem.findUnique({ where: { projectId_key: { projectId: project.id, key: "what" } } });
    const heard = cand?.value && !cand.confirmed ? cand.value : null;
    return frame(
      <>
        <h1 style={{ fontSize: "calc(var(--fs) * 1.1)" }}>오늘 이야기할 주제를 말씀해 주세요</h1>
        <p className="k-mute" style={{ margin: 0 }}>
          한두 마디로 짧게요.
          <br />예: ‘자식들에게 하고 싶은 말’
        </p>
        {!project.topic && <p className="k-note" style={{ marginTop: 12 }}>🎤 주제는 <strong>30초까지</strong> 녹음돼요.</p>}
        {heard ? (
          <>
            <p className="k-mute" style={{ margin: "22px 0 0" }}>이렇게 받아 적었어요</p>
            <div className="k-q" style={{ fontSize: "calc(var(--fs) * 1.15)" }}>‘{heard}’</div>
            {/* Tim 2026-12-03: the button at the bottom of the screen was not found → right under the topic */}
            <form action={useTopic.bind(null, token)} style={{ marginTop: 12 }}>
              <Submit>이 주제로 이야기 시작하기</Submit>
            </form>
            <form action={sayTopicAgain.bind(null, token)} style={{ marginTop: 10 }}>
              <Submit className="k-btn k-white">주제 다시 말하기</Submit>
            </form>
          </>
        ) : (
          <>
            <Recorder token={token} part="topic" maxSec={30} label="주제 말하기" />
            <WriteSheet k={`${project.id}:topic`} title="주제를 글로 써 주세요" action={writeTopic.bind(null, token)} placeholder="예: 자식들에게 하고 싶은 말" />
          </>
        )}
      </>,
    );
  }

  // ① 이야기 · 본론 녹음 — one screen the whole time (Tim 2026-12-04): each recording is saved at once,
  // the big button becomes [이어서 말하기], the last one can be heard or redone here. v4: no photos here
  // (one photo of the main person comes later, DEC-035).
  if (status === "telling") {
    const [n, photos, used, all, voices] = await Promise.all([
      db.telling.count({ where: { projectId: project.id, part: "story", excluded: false } }),
      v4 ? 0 : db.showing.count({ where: { projectId: project.id } }),
      storySeconds(project.id),
      // Tim 2026-12-11: everything said so far, oldest first, so a customer coming back sees where they left off
      db.telling.findMany({ where: { projectId: project.id, part: "story", excluded: false }, orderBy: { createdAt: "asc" } }),
      db.telling.count({ where: { projectId: project.id, part: "story", excluded: false, kind: "voice" } }),
    ]);
    const last = all.at(-1);
    // Tim 2026-12-11 이야기 넣기 (lib/oneStep.ts): the way the first part was given decides — 말 = 내 목소리, 글 = 성우
    const one = oneStep(project);
    const mode = one ? (project.service === "talk" ? "voice" : (all[0]?.kind ?? null)) : null;
    const canSay = !one || mode !== "text";
    const canWrite = !one || mode !== "voice";
    const narrator = one && mode === "text" ? voiceOf(project.voicePick) : null;
    const left = (one ? ONE_STEP_MAX_SEC : RECORD_MAX_SEC) - used;
    const usedMin = Math.floor(used / 60);
    const perTake = Math.min(600, left);
    return frame(
      <>
        {/* Tim 2026-12-06: no guide text here — the step name says it; only a topic chosen earlier is shown */}
        {project.topic && <h1>‘{project.topic}’,<br />말씀해 주세요</h1>}
        {left <= 0 ? (
          <p className="k-warn">
            이 이야기는 녹음을 30분까지 받아요. 다 채우셨어요. 아래 [다 했어요]를 눌러 주세요. 남은 이야기는 다음 편에서 하시면 돼요.
          </p>
        ) : (
          used >= RECORD_NOTICE_SEC && (
            <p className="k-note">
              벌써 {usedMin}분 말씀하셨어요. 영상 한 편에는 충분해요. 더 하실 이야기는 다음 편으로 남겨 두셔도 돼요.
            </p>
          )
        )}
        {last && (
          <section className="k-sofar" aria-label="지금까지 하신 이야기">
            <div className="k-saved">
              <span className="k-saved-ic" aria-hidden>
                <Icon name="check" />
              </span>
              <b className="k-saved-t">
                지금까지 하신 이야기 · {n}번{used >= 60 ? ` · ${usedMin}분` : ""}
                {photos ? ` · 사진 ${photos}장` : ""}
              </b>
            </div>
            <ol className="k-sofar-list">
              {all.map((t, i) => (
                <li key={t.id}>
                  <span className="k-sofar-n">{i + 1}</span>
                  <div className="k-sofar-b">
                    {t.kind === "voice" ? (
                      <>
                        <span className="k-mute k-small">말씀{t.durationSec ? ` · ${t.durationSec >= 60 ? `${Math.floor(t.durationSec / 60)}분 ` : ""}${t.durationSec % 60 ? `${t.durationSec % 60}초` : ""}` : ""}</span>
                        <audio controls preload="none" src={`/api/file/voice/${t.id}?t=${encodeURIComponent(token)}`} aria-label={`${i + 1}번째 말씀 듣기`} />
                        {t.text && <p className="k-sofar-text">{t.text}</p>}
                      </>
                    ) : (
                      <p className="k-sofar-text">{t.text}</p>
                    )}
                    {t.id === last.id && (
                      <ConfirmButton
                        className="k-tlink"
                        label="이것 지우기"
                        title={last.kind === "voice" ? "마지막 녹음을 지울까요?" : "마지막에 쓴 글을 지울까요?"}
                        body="지운 것은 글로 만들 때 쓰지 않아요. 그 앞의 말씀은 그대로 있어요."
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
        {one ? (
          <div className="k-say">
            {canSay && left > 0 && (
              <div className="k-way">
                <Recorder token={token} part="story" maxSec={perTake} autoSend small label={last ? "이어서 말하기" : "말로 하기"} />
                {!last && <p className="k-way-note"><Icon name="mic" /> 내 목소리가 그대로 영상에 들어가요</p>}
              </div>
            )}
            {canWrite && (
              <div className="k-way">
                <WriteSheet k={`${project.id}:story`} title="글로 써 주세요" label={last ? "이어서 쓰기" : "글로 쓰기"} action={writeStory.bind(null, token)} placeholder="생각나는 대로 적으시면 돼요." />
                {!last && <p className="k-way-note"><Icon name="pen" /> 성우가 읽어 드려요</p>}
              </div>
            )}
          </div>
        ) : (
          /* Tim 2026-12-06: [말로 대본작성] over [글로 대본작성], the same size (no big round mic) */
          <div className="k-say">
            {left > 0 && <Recorder token={token} part="story" maxSec={perTake} autoSend small label="말로 대본작성" />}
            <WriteSheet k={`${project.id}:story`} title="글로 써 주세요" label="글로 대본작성" action={writeStory.bind(null, token)} placeholder="생각나는 대로 적으시면 돼요." />
          </div>
        )}
        {/* Tim 2026-12-11 (가): a written story — only 남자 / 여자 for the 성우, with a sample to hear */}
        {one && mode === "text" && (
          <section className="k-narr" aria-label="읽어 드릴 성우 목소리">
            <b>읽어 드릴 성우 목소리</b>
            <div className="k-narr-row">
              {(["m", "f"] as const).map((g) => {
                const v = voiceOf(NARRATOR[g])!;
                const on = narrator?.key === v.key;
                return (
                  <div key={g} className={`k-narr-opt${on ? " on" : ""}`}>
                    <audio controls preload="none" src={voiceFile(v)} aria-label={`${g === "m" ? "남자" : "여자"} 목소리 들어 보기`} />
                    <form action={pickNarrator.bind(null, token, g)}>
                      <Submit className={`k-btn ${on ? "k-primary" : "k-white"}`}>
                        {on && <Icon name="check" />} {g === "m" ? "남자 목소리" : "여자 목소리"}
                      </Submit>
                    </form>
                  </div>
                );
              })}
            </div>
          </section>
        )}
        {/* Tim 2026-12-11: said in one's own voice (그림 영상) — 남자 / 여자, so the person in the pictures matches the voice */}
        {one && mode === "voice" && last && project.videoKind !== "talking" && (
          <section className="k-narr" aria-label="말씀하신 분">
            <b>말씀하신 분은요?</b>
            <div className="k-narr-row">
              {(["m", "f"] as const).map((g) => (
                <form key={g} action={pickTeller.bind(null, token, g)}>
                  <Submit className={`k-btn ${project.tellerGender === g ? "k-primary" : "k-white"}`}>
                    {project.tellerGender === g && <Icon name="check" />} {g === "m" ? "남자" : "여자"}
                  </Submit>
                </form>
              ))}
            </div>
            <p className="k-mute k-small" style={{ margin: 0 }}>그림 속 주인공을 맞춰 그려요.</p>
          </section>
        )}
        {/* Tim 2026-12-06: the next step sits right under [글로 대본작성] (not at the bottom), in its own shape and colour */}
        {n > 0 && one ? (
          mode === "text" && !narrator ? (
            <p className="k-mute k-small" style={{ textAlign: "center" }}>성우 목소리를 고르시면 다음 단계로 갈 수 있어요.</p>
          ) : mode === "voice" && project.videoKind !== "talking" && !project.tellerGender ? (
            <p className="k-mute k-small" style={{ textAlign: "center" }}>남자인지 여자인지 고르시면 다음 단계로 갈 수 있어요.</p>
          ) : (
            <ConfirmButton
              className="k-btn k-next"
              label={DONE_TELLING}
              title="이대로 영상에 쓸까요?"
              body={mode === "voice" ? "녹음하신 목소리를 그대로 영상에 넣어요. 그 뒤에는 이야기를 바꿀 수 없어요." : `쓰신 글을 성우(${narrator?.gender === "m" ? "남자" : "여자"} 목소리)가 읽어요. 그 뒤에는 글을 바꿀 수 없어요.`}
              yes="네, 이대로 할게요"
              no="더 할게요"
              action={doneTelling.bind(null, token)}
            />
          )
        ) : n > 0 &&
          (voices > 0 ? (
            <ConfirmButton
              className="k-btn k-next"
              label={DONE_TELLING}
              title="글로 만들어 보여 드릴까요?"
              body="말씀을 글로 옮기고, 잘 안 들린 곳은 먼저 여쭤 볼게요."
              yes="네, 부탁해요"
              no="더 할게요"
              action={doneTelling.bind(null, token)}
            />
          ) : (
            <form action={doneTelling.bind(null, token)}>
              <Submit className="k-btn k-next">{DONE_TELLING}</Submit>
            </form>
          ))}
        {!v4 && <PhotoButton token={token} />}
      </>,
    );
  }

  // ③ 그림 (design v4): 그림체 · 사진 한 장 · 마지막 확인 → then one waiting screen until the video
  if (project.making === "v4" && LOOK_STATUSES.includes(status)) return <LookStage token={token} found={found} who={who} sp={sp} exit={exit} />;
  if (project.making === "v4" && status === "reading") return <ReadingStage token={token} found={found} who={who} exit={exit} />;
  if (project.making === "v4" && status === "pictures_review") {
    // screen C (C4): no scene pictures to check — the customer's photos and the mood instead
    if (screenC(project)) return <PhotosStage token={token} found={found} who={who} sp={sp} exit={exit} />;
    return <PicturesStage token={token} found={found} who={who} sp={sp} exit={exit} />;
  }
  if (project.making === "v4" && status === "delivered") return <DeliveredStage token={token} found={found} who={who} exit={exit} />;
  if (project.making === "v4" && MAKING_STATUSES.includes(status)) return <MakingWait token={token} found={found} who={who} exit={exit} />;

  // waiting screens
  if (WAIT[status]) {
    let [title, body] = WAIT[status];
    // Tim 2026-12-04: a story only written, not said → no "잘 안 들린 곳"
    if (status === "hearing" && !(await db.telling.count({ where: { projectId: project.id, part: "story", excluded: false, kind: "voice" } }))) {
      [title, body] = ["쓰신 글을 정리하고 있어요", "잠깐이면 돼요."];
    } else if (oneStep(project) && (status === "hearing" || status === "own_making")) {
      // Tim 2026-12-11 이야기 넣기: no questions, no text to check — 영상 준비 comes next
      body = "1~2분쯤 걸려요. 다 되면 영상 준비로 넘어가요.";
    }
    return frame(
      <>
        {AUTO.has(status) && <AutoRefresh />}
        <Waiting title={title} body={body} />
      </>,
    );
  }
  if (status === "hearing_failed" || status === "draft_failed") {
    return frame(
      <>
        <Waiting icon="🙏" title="담당자가 확인하고 있어요" body="글로 옮기는 데 문제가 생겼어요. 말씀은 그대로 저장돼 있어요." />
        <form action={tryAgain.bind(null, token)} style={{ marginTop: 18 }}>
          <Submit className="k-btn k-white">다시 해 보기</Submit>
        </form>
      </>,
    );
  }

  // ② A2 잘 안 들린 곳 확인
  if (status === "unclear") {
    const spots = await db.unclearSpot.findMany({ where: { projectId: project.id }, orderBy: { order: "asc" } });
    const i = spots.findIndex((s) => s.status === "open");
    const spot = spots[i];
    if (!spot) return frame(<><AutoRefresh /><Waiting title="말씀을 글로 정리하고 있어요" /></>);
    return frame(
      <UnclearCard
        token={token}
        index={i}
        total={spots.length}
        spot={{ id: spot.id, heard: spot.heard, sentence: spot.sentence, whole: spot.whole, startSec: spot.startSec, endSec: spot.endSec }}
        audio={`/api/file/voice/${spot.tellingId}?t=${encodeURIComponent(token)}`}
      />,
    );
  }

  // ② B1 말씀하신 글 · 다듬을까요? — the text can be edited by hand first (Tim 2026-12-04)
  if (status === "own_review") {
    const own = await readingText(project.id);
    if (!own) return frame(<><AutoRefresh /><Waiting title="말씀을 글로 정리하고 있어요" /></>);
    const all = own.paragraphs.map((p) => p.text).join(" ");
    const sec = readSeconds(all);
    const said = (await db.telling.count({ where: { projectId: project.id, part: "story", excluded: false, kind: "voice" } })) > 0;
    return frame(
      <>
        {/* Tim 2026-12-06: no note above the text and no question under it — the two buttons say it */}
        <h1>{said ? "말씀하신 글" : "쓰신 글"}</h1>
        <EditText
          title={project.topic ?? ""}
          initial={own.paragraphs.map((p) => p.text).join("\n\n")}
          foot={
            <p className="k-time">
              <LengthLine sec={sec} target={project.targetSec} kind={project.steps7 ? asKind(project.videoKind) : null} />
            </p>
          }
          choices={[
            { label: "✨ AI가 다듬어 주세요", action: askPolish.bind(null, token), primary: true },
            {
              label: "🗣 이대로 쓸게요",
              action: useOwnWords.bind(null, token),
              confirm: { title: "이 글로 정할까요?", body: project.steps7 ? DECIDE7 : "정하시면 이 글로 영상을 만들기 시작해요. 그 뒤에는 글을 바꿀 수 없어요.", yes: "네, 정할게요" },
            },
          ]}
        />
      </>,
    );
  }

  // ② B2 (v4, Tim 2026-12-04): the polished text at once, ready to edit by hand, then decide. No Tim check, no opinion rounds.
  if (status === "draft_customer_review" && project.making === "v4") {
    const draft = await readingText(project.id);
    if (!draft) return frame(<><AutoRefresh /><Waiting title="글을 준비하고 있어요" /></>);
    const own = await db.draft.findFirst({ where: { projectId: project.id, kind: "own" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } });
    const sec = readSeconds(draft.paragraphs.map((p) => p.text).join(" "));
    return frame(
      <>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
          <h1>다듬은 글 · 어떠세요?</h1>
          {own && (
            <SheetButton label="말씀하신 글 보기" className="k-link">
              <h3>말씀하신 글</h3>
              <TextView title={project.topic ?? ""} paragraphs={own.paragraphs.map((p) => p.text)} />
            </SheetButton>
          )}
        </div>
        {draft.aiNote && (
          <div className="k-note">
            <b>AI가 한 일</b>
            {draft.aiNote}
          </div>
        )}
        <EditText
          title={draft.title || project.topic || ""}
          initial={draft.paragraphs.map((p) => p.text).join("\n\n")}
          foot={<p className="k-time"><LengthLine sec={sec} target={project.targetSec} kind={project.steps7 ? asKind(project.videoKind) : null} /></p>}
          choices={[
            {
              label: "좋아요, 이 글로 할게요",
              action: usePolished.bind(null, token),
              primary: true,
              confirm: { title: "이 글로 정할까요?", body: project.steps7 ? DECIDE7 : "정하시면 이 글로 영상을 만들기 시작해요. 그 뒤에는 글을 바꿀 수 없어요.", yes: "네, 정할게요" },
            },
            {
              label: "다듬지 않고 말씀 그대로 쓸게요",
              action: useOwnWords.bind(null, token),
              link: true,
              withText: false,
              confirm: { title: "말씀 그대로 정할까요?", body: "다듬기 전의 말씀하신 글로 영상을 만들기 시작해요. 그 뒤에는 글을 바꿀 수 없어요.", yes: "네, 정할게요" },
            },
          ]}
        />
      </>,
    );
  }

  // ② B2 다듬은 글 · 어떠세요?
  if (status === "draft_customer_review") {
    const draft = await readingText(project.id);
    if (!draft) return frame(<><AutoRefresh /><Waiting title="글을 준비하고 있어요" /></>);
    const [own, rounds, lastOp] = await Promise.all([
      db.draft.findFirst({ where: { projectId: project.id, kind: "own" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } }),
      db.opinion.findMany({ where: { projectId: project.id, status: "done" }, orderBy: { createdAt: "asc" } }),
      db.opinion.findFirst({ where: { projectId: project.id, draftId: draft.id }, orderBy: { createdAt: "desc" } }),
    ]);
    const list = numbered(draft.paragraphs);
    const sec = readSeconds(list.map((x) => x.s).join(" "));
    const first = draft.paragraphs.every((p) => !p.changed) && !rounds.length;
    return frame(
      <>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
          <h1>{first ? "다듬은 글" : "고친 글"} · 어떠세요?</h1>
          {own && (
            <SheetButton label="말씀하신 글 보기" className="k-link">
              <h3>말씀하신 글</h3>
              <TextView title={project.topic ?? ""} paragraphs={own.paragraphs.map((p) => p.text)} />
            </SheetButton>
          )}
        </div>
        {draft.aiNote && (
          <div className="k-note">
            <b>{first ? "AI가 한 일" : "AI의 대답"}</b>
            {draft.aiNote}
          </div>
        )}
        {lastOp?.status === "not_found" && <p className="k-warn">어느 문장인지 잘 모르겠어요. 글에서 그 문장을 눌러 주세요.</p>}
        <OpinionArea
          token={token}
          pid={project.id}
          title={draft.title || project.topic || ""}
          paras={draft.paragraphs.map((_, pi) => list.filter((x) => x.para === pi).map((x) => ({ n: x.n, s: x.s, y: x.y })))}
        />
        <p className="k-time">
          소리 내어 읽으면 {showMinutes(sec)}쯤 (영상 {showMinutes(project.targetSec)})
        </p>
        {rounds.length > 0 && (
          <div className="k-history">
            <span>지금까지 {rounds.length}번 고쳤어요</span>
            <SheetButton label="고친 내용 보기" className="k-link">
              <h3>고친 내용</h3>
              <div className="k-text">
                {rounds.map((r, k) => (
                  <p key={r.id}>
                    <b>{k + 1}.</b> “{r.text}”
                  </p>
                ))}
              </div>
            </SheetButton>
          </div>
        )}
      </>,
      <>
        <ConfirmButton
          label="좋아요, 이 글로 할게요"
          title="다듬은 글로 정할까요?"
          body="정하시면 이 글로 영상을 만들기 시작해요. 그 뒤에는 글을 바꿀 수 없어요."
          yes="네, 정할게요"
          action={usePolished.bind(null, token)}
        />
        <ConfirmButton
          className="k-link"
          label="다듬지 않고 말씀 그대로 쓸게요"
          title="말씀 그대로 정할까요?"
          body="정하시면 다듬기 전의 말씀하신 글로 영상을 만들기 시작해요. 그 뒤에는 글을 바꿀 수 없어요."
          yes="네, 정할게요"
          action={useOwnWords.bind(null, token)}
        />
      </>,
    );
  }

  // ② D 이렇게 고칠게요
  if (status === "fix_review") {
    const op = await openFixes(project.id);
    const fixes = op?.fixes ?? [];
    const i = fixes.findIndex((f) => f.status === "proposed");
    if (!op || i < 0) return frame(<><AutoRefresh /><Waiting title="고친 것을 글에 넣고 있어요" /></>);
    const draft = await db.draft.findUniqueOrThrow({ where: { id: op.draftId }, include: { paragraphs: { orderBy: { order: "asc" } } } });
    const list = numbered(draft.paragraphs);
    const okFixes = fixes.filter((f) => f.status === "ok");
    const fix = fixes[i];
    return frame(
      <FixCard
        token={token}
        index={i}
        total={fixes.length}
        fix={{ id: fix.id, kind: fix.kind, sentenceNo: fix.sentenceNo, before: fix.before, after: fix.after, said: fix.said }}
        full={{
          title: draft.title || project.topic || "",
          paras: draft.paragraphs.map((_, pi) => list.filter((x) => x.para === pi).map((x) => ({ n: x.n, s: x.s }))),
          ok: okFixes.map((f) => ({ kind: f.kind, sentenceNo: f.sentenceNo, after: f.after })),
        }}
      />,
    );
  }

  // ③ 장면 · ④ 영상
  if (step === 2) return <ScenesStage token={token} found={found} who={who} sp={sp} exit={exit} />;
  if (step === 3) return <VideoStage token={token} found={found} who={who} exit={exit} />;

  return frame(<Waiting title="잠시만 기다려 주세요" body="담당자가 확인하고 있어요." />);
}

function TextView({ title, paragraphs }: { title: string; paragraphs: string[] }) {
  return (
    <div className="k-text">
      <p style={{ fontWeight: 800 }}>{title}</p>
      {paragraphs.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  );
}

/** Tim 2026-12-06: the way out of 1 대본 작성 — a check, the words, an arrow. */
const DONE_TELLING = (
  <>
    <Icon name="check" /> 다 했어요 · 다음 단계로 <Icon name="chev" />
  </>
);

function WriteSheet({ k, title, label = "글로 쓰기", action, placeholder }: { k: string; title: string; label?: string; action: (f: FormData) => Promise<void>; placeholder?: string }) {
  return (
    <SheetButton label={<><Icon name="pen" /> {label}</>} closeOnSubmit>
      <h3>{title}</h3>
      <form action={action} className="k-stack">
        <KeepText k={k} placeholder={placeholder} />
        <Submit>보내기</Submit>
      </form>
    </SheetButton>
  );
}

function PhotoButton({ token }: { token: string }) {
  return (
    <SheetButton label="📷 사진 보여주기">
      <h3>사진이나 영상을 보여 주세요</h3>
      <p className="k-mute" style={{ margin: 0 }}>종이 사진이나 편지는 휴대폰으로 찍어서 올리셔도 좋아요.</p>
      <PhotoUpload token={token} />
    </SheetButton>
  );
}

/** DEC-039: the text as a video is about N minutes; longer than the length paid for → we ask once it is decided. */
function LengthLine({ sec, target, kind }: { sec: number; target: number; kind: VideoKind | null }) {
  // DEC-043: a 7-step story pays by the script length — show the price, and the 10-minute limit
  if (kind) {
    const price = scriptPrice(kind, sec);
    return (
      <>
        영상으로 대략 {showMinutes(sec)} · <b style={{ display: "inline" }}>{dollars(price.cents)}</b>
        {price.over && <b style={{ display: "block", marginTop: 4 }}>영상은 10분까지예요. 글을 조금 줄여 주세요.</b>}
      </>
    );
  }
  return (
    <>
      영상으로 대략 {showMinutes(sec)} · 고르신 길이는 {showMinutes(target)}까지
      {sec > target + 20 && <b style={{ display: "block", marginTop: 4 }}>고르신 길이보다 길어요. 정하시면 어떻게 할지 여쭤 볼게요.</b>}
    </>
  );
}
