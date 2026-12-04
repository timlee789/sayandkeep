import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell, Waiting, type Back } from "@/components/v9/Shell";
import { stepOf } from "@/lib/status";
import { ConfirmButton, SheetButton, Submit } from "@/components/v9/Client";
import { AutoRefresh, Recorder } from "@/components/v9/Recorder";
import { numbered, openFixes, readSeconds, readingText, RECORD_MAX_SEC, RECORD_NOTICE_SEC, showMinutes, storySeconds } from "@/lib/story";
import { backFixes, backOwn, backTelling, backTopic, backUnclear, doneTelling, sayTopicAgain, tryAgain, useOwnWords, usePolished, useTopic, writeStory, writeTopic, askPolish } from "../v9actions";
import { KeepText } from "@/components/v9/Keep";
import { FixCard, OpinionArea, PhotoUpload, UnclearCard } from "./Parts";
import { ScenesStage, VideoStage } from "./Later";
import { LookStage, MakingWait } from "./Look";
import { LOOK_STATUSES, MAKING_STATUSES } from "@/lib/look";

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
  const back: Back = status === "telling" ? (project.topic ? backTopic.bind(null, token) : exit) : (BACK[status] ?? exit);
  const frame = (children: React.ReactNode, foot?: React.ReactNode) => (
    <Shell who={who} step={step} foot={foot} back={back} map={{ token, status, hasTopic: Boolean(project.topic), account: Boolean(project.accountId), making: project.making }}>
      {children}
    </Shell>
  );

  // ① 이야기 · 주제 말하기
  if (status === "telling" && !project.topic) {
    const cand = await db.scopeItem.findUnique({ where: { projectId_key: { projectId: project.id, key: "what" } } });
    const heard = cand?.value && !cand.confirmed ? cand.value : null;
    return frame(
      <>
        <h1 style={{ fontSize: "calc(var(--fs) * 1.1)" }}>오늘 이야기할 주제를 말씀해 주세요</h1>
        <p className="k-mute" style={{ margin: 0 }}>
          한두 마디로 짧게요.
          <br />예: ‘자식들에게 하고 싶은 말’
        </p>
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

  // ① 이야기 · 본론 녹음
  if (status === "telling") {
    const [n, photos, used] = await Promise.all([
      db.telling.count({ where: { projectId: project.id, part: "story", excluded: false } }),
      db.showing.count({ where: { projectId: project.id } }),
      storySeconds(project.id),
    ]);
    const left = RECORD_MAX_SEC - used;
    const usedMin = Math.floor(used / 60);
    return frame(
      <>
        <h1 style={{ fontSize: "calc(var(--fs) * 1.1)" }}>그럼 ‘{project.topic}’에 대해 말씀해 주세요.</h1>
        <p className="k-mute" style={{ margin: 0 }}>
          편하게, 생각나는 대로요. 몇 번에 나눠 하셔도 돼요.
          <br />
          {showMinutes(project.targetSec)} 영상에는 {project.targetSec > 180 ? "10–20분" : "5–10분"} 말씀이면 충분해요.
        </p>
        {left <= 0 ? (
          <p className="k-warn">
            이 이야기는 녹음을 30분까지 받아요. 다 채우셨어요. 아래 [다 했어요]를 눌러 주세요. 남은 이야기는 다음 편에서 하시면 돼요.
          </p>
        ) : used >= RECORD_NOTICE_SEC ? (
          <p className="k-note">
            벌써 {usedMin}분 말씀하셨어요. 영상 한 편에는 충분해요. 더 하실 이야기는 다음 편으로 남겨 두셔도 돼요.
          </p>
        ) : (
          n > 0 && <p className="k-note">잘 받았어요. 더 하실 말씀이 있으면 이어서 해 주세요.</p>
        )}
        {left > 0 && <Recorder token={token} part="story" maxSec={Math.min(600, left)} />}
        <div className="k-row">
          <WriteSheet k={`${project.id}:story`} title="글로 써 주세요" action={writeStory.bind(null, token)} placeholder="생각나는 대로 적으시면 돼요." />
          <PhotoButton token={token} />
        </div>
        {(n > 0 || photos > 0) && (
          <div className="k-history">
            <span>
              지금까지 {n}번{used >= 60 ? ` · ${usedMin}분` : ""} 말씀하셨어요{photos ? ` · 사진 ${photos}장` : ""}
            </span>
          </div>
        )}
      </>,
      n > 0 ? (
        <ConfirmButton
          label="다 했어요, 글로 만들어 주세요"
          title="글로 만들어 드릴까요?"
          body="말씀을 글로 옮기고, 잘 안 들린 곳은 먼저 여쭤 볼게요."
          yes="네, 부탁해요"
          no="더 할게요"
          action={doneTelling.bind(null, token)}
        />
      ) : undefined,
    );
  }

  // ③ 그림 (design v4): 그림체 · 사진 한 장 · 마지막 확인 → then one waiting screen until the video
  if (project.making === "v4" && LOOK_STATUSES.includes(status)) return <LookStage token={token} found={found} who={who} exit={exit} />;
  if (project.making === "v4" && MAKING_STATUSES.includes(status)) return <MakingWait token={token} found={found} who={who} exit={exit} />;

  // waiting screens
  if (WAIT[status]) {
    const [title, body] = WAIT[status];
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

  // ② B1 말씀하신 글 · 다듬을까요?
  if (status === "own_review") {
    const own = await readingText(project.id);
    if (!own) return frame(<><AutoRefresh /><Waiting title="말씀을 글로 정리하고 있어요" /></>);
    const all = own.paragraphs.map((p) => p.text).join(" ");
    const sec = readSeconds(all);
    return frame(
      <>
        <h1>말씀하신 글</h1>
        <div className="k-note">
          <b>이 글은</b>말씀하신 그대로예요. ‘음, 그러니까’ 같은 말과 되풀이만 뺐어요.
        </div>
        <TextView title={project.topic ?? ""} paragraphs={own.paragraphs.map((p) => p.text)} />
        <p className="k-time">
          소리 내어 읽으면 {showMinutes(sec)}쯤{sec > project.targetSec + 20 ? ` · 영상은 ${showMinutes(project.targetSec)}까지예요. 정하신 뒤에 여쭤 볼게요` : ""}
        </p>
        <p style={{ marginTop: 18, fontWeight: 700 }}>
          이 글을 AI가 다듬어 드릴까요,
          <br />
          아니면 말씀 그대로 쓰실까요?
        </p>
      </>,
      <>
        <ConfirmButton
          className="k-btn k-white"
          label="🗣 말씀 그대로 쓸게요"
          title="말씀 그대로 정할까요?"
          body="정하시면 이 글로 영상을 만들기 시작해요. 그 뒤에는 글을 바꿀 수 없어요."
          yes="네, 정할게요"
          action={useOwnWords.bind(null, token)}
        />
        <form action={askPolish.bind(null, token)}>
          <Submit>✨ AI가 다듬어 주세요</Submit>
        </form>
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

function WriteSheet({ k, title, action, placeholder }: { k: string; title: string; action: (f: FormData) => Promise<void>; placeholder?: string }) {
  return (
    <SheetButton label="✍ 글로 쓰기" closeOnSubmit>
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
