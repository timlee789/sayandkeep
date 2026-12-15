import { db } from "@/lib/db";
import { inLane, laneOf } from "@/lib/customer";
import { redirect } from "next/navigation";
import type { resolveToken } from "@/lib/access";
import { Shell, Waiting, type Back } from "@/components/v9/Shell";
import { stepOf } from "@/lib/status";
import { Submit } from "@/components/v9/Client";
import { AutoRefresh } from "@/components/v9/Recorder";
import { backOwn, backTelling, backUnclear, tryAgain } from "../v9actions";
import { ScenesStage, VideoStage } from "./Later";
import { LookStage } from "./Look";
import { MakingWait } from "./MakingWait";
import { ReadingStage } from "./Reading";
import { DeliveredStage, PicturesStage } from "./Pictures";
import { PhotosStage } from "./Photos";
import { screenC } from "@/lib/talking";
import { V9Clips } from "./Clips";
import { V9Keep } from "./Keep";
import { TellingStage } from "./Telling";
import { TEXT_STATUSES, TextStage } from "./TextReview";
import { LOOK_STATUSES, MAKING_STATUSES } from "@/lib/look";
import { oneStep } from "@/lib/oneStep";
import { serviceTag } from "@/lib/services";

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
  };
  const back: Back = status === "telling" ? exit : (BACK[status] ?? exit);
  const frame = (children: React.ReactNode, foot?: React.ReactNode) => (
    <Shell who={who} service={serviceTag(found.project)} step={step} foot={foot} back={back} map={{ token, status, hasTopic: Boolean(project.topic), account: Boolean(project.accountId), making: project.making }}>
      {children}
    </Shell>
  );

  // DEC-039: canceled (and refunded) before the pictures started
  if (status === "canceled" || project.canceledAt) {
    // A5 (Tim 2026-12-13): a pilot customer paid nothing — no refund words
    const { isPilotFree } = await import("@/lib/customer");
    const pilot = await isPilotFree(project.accountId);
    return (
      <Shell who={who} service={serviceTag(found.project)} back={exit}>
        <h1>{pilot ? "그만두었어요" : "취소했어요"}</h1>
        {!pilot && <p>내신 돈은 모두 돌려 드렸어요. 카드에 따라 며칠 걸릴 수 있어요.</p>}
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
          where: { accountId: project.accountId, ...inLane(laneOf(project.videoKind)), id: { not: project.id }, paidAt: null, canceledAt: null, stoppedAt: null, status: { notIn: ["canceled", "delivered", "done"] } },
          select: { topic: true },
        })
      : null;
    const { resumeStory } = await import("@/app/start/actions");
    return (
      <Shell who={who} service={serviceTag(found.project)} back="/my">
        {/* D13 (Tim 2026-12-13): an edit is not a story or a text */}
        <h1>{project.videoKind === "clips" ? "쉬고 있는 편집 영상이에요" : "쉬고 있는 이야기예요"}</h1>
        <p>{project.videoKind === "clips" ? "올리신 영상과 사진은 그대로 있어요." : "쓰시던 글은 그대로 있어요."}</p>
        {other ? (
          <>
            <p className="k-mute">지금 만드는 것({other.topic ?? "새 이야기"})이 있어요. 시작하기 전의 영상은 한 번에 하나씩 만들어요.</p>
            <form action={resumeStory.bind(null, project.id)} style={{ marginTop: 16 }}>
              <Submit className="k-btn k-primary">만드는 것으로 가기</Submit>
            </form>
          </>
        ) : (
          <form action={resumeStory.bind(null, project.id)} style={{ marginTop: 16 }}>
            <Submit className="k-btn k-primary">다시 이어서 하기</Submit>
          </form>
        )}
        <a className="k-btn k-white" href="/my" style={{ marginTop: 10 }}>
          내 영상
        </a>
      </Shell>
    );
  }

  // 말씀만 하세요: its own screens, free, so before the pay-first check below
  if (project.service === "keep") return <V9Keep token={token} found={found} sp={sp} />;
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

  // ① 이야기 넣기 (Telling.tsx)
  if (status === "telling") return <TellingStage token={token} found={found} frame={frame} />;


  // ③ 그림 (design v4): 그림체 · 사진 한 장 · 마지막 확인 → then one waiting screen until the video.
  // Every story still being made is v4 (Tim 2026-12-12: none of the older way left in progress); the older way's
  // screens were removed. A finished older story keeps its own last screen (below), so only delivered asks.
  if (LOOK_STATUSES.includes(status)) return <LookStage token={token} found={found} who={who} sp={sp} exit={exit} />;
  if (status === "reading") return <ReadingStage token={token} found={found} who={who} exit={exit} />;
  if (status === "pictures_review") {
    // screen C (C4): no scene pictures to check — the customer's photos and the mood instead
    if (screenC(project)) return <PhotosStage token={token} found={found} who={who} sp={sp} exit={exit} />;
    return <PicturesStage token={token} found={found} who={who} sp={sp} exit={exit} />;
  }
  if (project.making === "v4" && status === "delivered") return <DeliveredStage token={token} found={found} who={who} exit={exit} />;
  // B7 (Tim 2026-12-13): after [좋아요] — "YouTube에 올릴 준비" (it showed "영상을 만들고 있어요" before)
  if (status === "youtube_preparing" || status === "youtube_failed") return <VideoStage token={token} found={found} who={who} exit={exit} />;
  if (MAKING_STATUSES.includes(status)) return <MakingWait token={token} found={found} who={who} exit={exit} />;

  // waiting screens
  if (WAIT[status]) {
    let [title, body] = WAIT[status];
    // Tim 2026-12-04: a story only written, not said → no "잘 안 들린 곳"
    if (status === "hearing" && !(await db.telling.count({ where: { projectId: project.id, part: "story", excluded: false, kind: "voice" } }))) {
      [title, body] = ["쓰신 글을 정리하고 있어요", "잠깐이면 돼요."];
    } else if (oneStep(project) && (status === "hearing" || status === "own_making")) {
      // Tim 2026-12-11 이야기 넣기: no questions, no text to check — 영상 준비 comes next
      body = project.videoKind === "talking" ? "1~2분쯤 걸려요. 다 되면 얼굴 사진을 올리는 화면으로 넘어가요." : "1~2분쯤 걸려요. 다 되면 시작하기 화면으로 넘어가요."; // C6 (Tim 2026-12-13): no "영상 준비" step on screen
    }
    return frame(
      <>
        {/* A2 (Tim 2026-12-13): every waiting screen moves on by itself (slower where Tim has to look first) */}
        <AutoRefresh every={AUTO.has(status) ? 4000 : 15000} />
        <Waiting title={title} body={body} />
      </>,
    );
  }
  if (status === "hearing_failed" || status === "draft_failed") {
    return frame(
      <>
        {/* B12 (Tim 2026-12-13): one clear thing to do — try again; Tim is told either way */}
        <Waiting icon="🙏" title="글로 옮기다 문제가 생겼어요" body="말씀은 그대로 저장돼 있어요. [다시 해 보기]를 눌러 주세요. 그래도 안 되면 담당자가 고쳐서 알려 드려요." />
        <form action={tryAgain.bind(null, token)} style={{ marginTop: 18 }}>
          <Submit className="k-btn k-primary">다시 해 보기</Submit>
        </form>
      </>,
    );
  }

  // ② 글 확인 (TextReview.tsx)
  if (TEXT_STATUSES.includes(status)) return <TextStage token={token} found={found} frame={frame} />;

  // ③ 장면 · ④ 영상
  if (step === 2) return <ScenesStage token={token} found={found} who={who} sp={sp} exit={exit} />;
  if (step === 3) return <VideoStage token={token} found={found} who={who} exit={exit} />;

  return frame(<Waiting title="잠시만 기다려 주세요" body="담당자가 확인하고 있어요." />);
}
