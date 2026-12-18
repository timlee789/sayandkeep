import { db } from "@/lib/db";
import { Icon } from "@/components/v9/Icons";
import type { resolveToken } from "@/lib/access";
import { ConfirmButton, SheetButton, Submit } from "@/components/v9/Client";
import { PlayButton } from "@/components/v9/Senior";
import { Recorder } from "@/components/v9/Recorder";
import { RECORD_MAX_SEC, RECORD_NOTICE_SEC, storySeconds } from "@/lib/story";
import { doneTelling, dropLastStory, pickNarrator, pickTeller, writeStory } from "../v9actions";
import { KeepText } from "@/components/v9/Keep";
import { NARRATOR, ONE_STEP_MAX_SEC, oneStep } from "@/lib/oneStep";
import { voiceFile, voiceOf } from "@/lib/voices";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;
type Frame = (children: React.ReactNode, foot?: React.ReactNode) => React.ReactNode;

// ① 이야기 · 본론 녹음 — one screen the whole time (Tim 2026-12-04): each recording is saved at once,
// the big button becomes [이어서 말하기], the last one can be heard or redone here. No photos here
// (one photo of the main person comes later, DEC-035).
export async function TellingStage({ token, found, frame }: { token: string; found: Found; frame: Frame }) {
  const { project } = found;
  const [n, used, all, voices] = await Promise.all([
    db.telling.count({ where: { projectId: project.id, part: "story", excluded: false } }),
    storySeconds(project.id),
    // Tim 2026-12-11: everything said so far, oldest first, so a customer coming back sees where they left off
    db.telling.findMany({ where: { projectId: project.id, part: "story", excluded: false }, orderBy: { createdAt: "asc" } }),
    db.telling.count({ where: { projectId: project.id, part: "story", excluded: false, kind: "voice" } }),
  ]);
  const last = all.at(-1);
  // C8 (Tim 2026-12-13): the last [다 했어요] found no words in the recording
  const lastEvent = await db.event.findFirst({ where: { projectId: project.id, type: { in: ["hearing_empty", "telling", "voice", "story_telling"] } }, orderBy: { createdAt: "desc" }, select: { type: true } });
  const heardNothing = lastEvent?.type === "hearing_empty";
  // Tim 2026-12-11 이야기 넣기 (lib/oneStep.ts): the way the first part was given decides — 말 = 내 목소리, 글 = 성우
  const one = oneStep(project);
  const mode = one ? (project.service === "talk" ? "voice" : (all[0]?.kind ?? null)) : null;
  const canSay = !one || mode !== "text";
  const canWrite = !one || mode !== "voice";
  const narrator = one && mode === "text" ? voiceOf(project.voicePick) : null;
  const left = (one ? ONE_STEP_MAX_SEC : RECORD_MAX_SEC) - used;
  const usedMin = Math.floor(used / 60);
  const perTake = Math.min(600, left);
  const maxMin = Math.round((one ? ONE_STEP_MAX_SEC : RECORD_MAX_SEC) / 60); // A8 (Tim 2026-12-13): the real limit (10 min, not 30)
  const nearEnd = one ? left > 0 && left <= 120 : used >= RECORD_NOTICE_SEC;
  // 시니어 UI 2단계 (Tim 2026-12-18, 검토 U6): the way to the next step is pinned to the bottom of the screen (it was under
  // everything, out of sight after the recordings); while a pick is missing it shows, greyed, what to pick first
  const next =
    n > 0 && one ? (
      mode === "text" && !narrator ? (
        <Blocked why="위에서 읽어 드릴 성우 목소리를 고르시면 다음 단계로 갈 수 있어요." />
      ) : project.videoKind !== "talking" && !project.tellerGender ? (
        <Blocked why="위에서 이야기 주인공이 남자인지 여자인지 고르시면 다음 단계로 갈 수 있어요." />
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
      ));
  return frame(
    <>
      {/* Tim 2026-12-06: no guide text here — the step name says it; only a topic chosen earlier is shown */}
      {project.topic && <h1>‘{project.topic}’,<br />말씀해 주세요</h1>}
      {/* B11 (Tim 2026-12-13): what to do here, how long, and what comes next */}
      {one && !project.topic && !last && (
        <>
          <h1>이야기를 들려주세요</h1>
          <ul className="k-points">
            <li>3분쯤이면 충분해요. {maxMin}분까지 받아요.</li>
            <li>여러 번 나눠 하셔도 돼요. 하신 것은 저장돼요.</li>
            {project.service === "talk" ? (
              <li>말로만 해요. 다음에 얼굴이 정면으로 보이는 사진 한 장을 올려요.</li>
            ) : (
              <li>말로 하시면 내 목소리가, 글로 쓰시면 성우 목소리가 영상에 들어가요. 처음 고르신 한 가지로 이어서 해요.</li>
            )}
          </ul>
        </>
      )}
      {heardNothing && (
        <p className="k-warn">녹음에서 말씀이 들리지 않았어요. 마이크를 손으로 가리지 마시고, 휴대폰을 입 가까이 두고 다시 말씀해 주세요.</p>
      )}
      {left <= 0 ? (
        <p className="k-warn">
          이 이야기는 녹음을 {maxMin}분까지 받아요. 다 채우셨어요. 아래 [다 했어요]를 눌러 주세요. 남은 이야기는 다음 편에서 하시면 돼요.
        </p>
      ) : (
        nearEnd && (
          <p className="k-note">
            {one ? `녹음은 ${Math.ceil(left / 60)}분쯤 더 하실 수 있어요. 영상 한 편에는 충분해요.` : `벌써 ${usedMin}분 말씀하셨어요. 영상 한 편에는 충분해요. 더 하실 이야기는 다음 편으로 남겨 두셔도 돼요.`}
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
                      <PlayButton src={`/api/file/voice/${t.id}?t=${encodeURIComponent(token)}`} label={`${i + 1}번째 말씀 듣기`} />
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
                  <PlayButton src={voiceFile(v)} label="들어 보기" />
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
      {/* B2 (Tim 2026-12-13): asked for a written story too — the 성우's voice is not the main person */}
      {one && mode && last && project.videoKind !== "talking" && (
        <section className="k-narr" aria-label="이야기 주인공">
          <b>이야기 주인공은요?</b>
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
    </>,
    next || undefined,
  );
}

/** Not yet: the button, greyed, and what is missing. */
function Blocked({ why }: { why: string }) {
  return (
    <>
      <p className="k-foot-why">{why}</p>
      <button type="button" className="k-btn k-next" disabled>
        {DONE_TELLING}
      </button>
    </>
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
