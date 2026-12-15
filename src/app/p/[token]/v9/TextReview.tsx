import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Waiting } from "@/components/v9/Shell";
import { SheetButton } from "@/components/v9/Client";
import { AutoRefresh } from "@/components/v9/Recorder";
import { readSeconds, readingText, showMinutes } from "@/lib/story";
import { useOwnWords, usePolished, askPolish, backTelling } from "../v9actions";
import { oneStep } from "@/lib/oneStep";
import { Submit } from "@/components/v9/Client";
import { UnclearCard } from "./Parts";
import { EditText } from "./EditText";
import { asKind, scriptPrice, type VideoKind } from "@/lib/price";
import { dollars } from "@/lib/customer";
import { KEEP_TEXT_MAX_SEC } from "@/lib/keep/rules";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;
type Frame = (children: React.ReactNode, foot?: React.ReactNode) => React.ReactNode;

const DECIDE7 = "정하시면 다음은 읽을 목소리와 영상 준비예요. 그 뒤에는 글을 바꿀 수 없어요.";
export const TEXT_STATUSES = ["unclear", "own_review", "draft_customer_review"];

/** ② 글 확인: 잘 안 들린 곳 (A2) · 말씀하신 글 (B1) · 다듬은 글 (B2). */
export async function TextStage({ token, found, frame }: { token: string; found: Found; frame: Frame }) {
  const { project } = found;
  const status = project.status;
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
    // B3 (Tim 2026-12-13): 이야기 넣기 lands here only when the story is too long for one video. AI polishing would
    // quietly swap the customer's own voice for a 성우, and cutting a said story by hand would leave the recording
    // long — so: a said story goes back to drop a recording; a written one is shortened by hand (no AI).
    if (oneStep(project)) {
      if (said) {
        return frame(
          <>
            <h1>이야기가 영상 한 편보다 길어요</h1>
            <p>
              영상 한 편은 10분까지예요. 지금 말씀은 {showMinutes(sec)}쯤이에요. [이야기 넣기로 돌아가기]를 누르시고, 마지막 녹음을 지우신 뒤 [다 했어요]를 다시 눌러
              주세요. 남은 이야기는 다음 편으로 만드시면 돼요.
            </p>
            <form action={backTelling.bind(null, token)} style={{ marginTop: 16 }}>
              <Submit>이야기 넣기로 돌아가기</Submit>
            </form>
          </>,
        );
      }
      return frame(
        <>
          <h1>글이 영상 한 편보다 길어요</h1>
          <p className="k-mute" style={{ margin: 0 }}>영상 한 편은 10분까지예요. 아래 글을 줄여 주세요.</p>
          <EditText
            title={project.topic ?? ""}
            initial={own.paragraphs.map((p) => p.text).join("\n\n")}
            foot={
              <p className="k-time">
                <LengthLine sec={sec} target={project.targetSec} kind={asKind(project.videoKind)} keep={Boolean(project.keepFromId)} />
              </p>
            }
            choices={[
              {
                label: "이대로 쓸게요",
                action: useOwnWords.bind(null, token),
                primary: true,
                confirm: { title: "이 글로 정할까요?", body: "쓰신 글을 성우가 읽어요. 그 뒤에는 글을 바꿀 수 없어요.", yes: "네, 정할게요" },
              },
            ]}
          />
        </>,
      );
    }
    return frame(
      <>
        {/* Tim 2026-12-06: no note above the text and no question under it — the two buttons say it */}
        <h1>{said ? "말씀하신 글" : "쓰신 글"}</h1>
        <EditText
          title={project.topic ?? ""}
          initial={own.paragraphs.map((p) => p.text).join("\n\n")}
          foot={
            <p className="k-time">
              <LengthLine sec={sec} target={project.targetSec} kind={project.steps7 ? asKind(project.videoKind) : null} keep={Boolean(project.keepFromId)} />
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
  if (status === "draft_customer_review") {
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
          foot={<p className="k-time"><LengthLine sec={sec} target={project.targetSec} kind={project.steps7 ? asKind(project.videoKind) : null} keep={Boolean(project.keepFromId)} /></p>}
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
  return null;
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

/** DEC-039: the text as a video is about N minutes; longer than the length paid for → we ask once it is decided. */
function LengthLine({ sec, target, kind, keep }: { sec: number; target: number; kind: VideoKind | null; keep?: boolean }) {
  // DEC-043: a 7-step story pays by the script length — show the price, and the 10-minute limit
  if (kind) {
    const price = scriptPrice(kind, sec);
    return (
      <>
        영상으로 대략 {showMinutes(sec)} · <b style={{ display: "inline" }}>{dollars(price.cents)}</b>
        {(keep ? sec > KEEP_TEXT_MAX_SEC : price.over) && <b style={{ display: "block", marginTop: 4 }}>영상은 10분까지예요. 글을 조금 줄여 주세요.</b>}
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
