import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell, Waiting } from "@/components/v9/Shell";
import { LOOKS, isLook } from "@/lib/look";
import { customerVoice } from "@/lib/reader";
import { MAX_AI_REDOS } from "@/lib/collect";
import { PICTURE_HOURS_WORD } from "@/lib/hours";
import { notPictureText } from "@/lib/videoFix";
import { Icon } from "@/components/v9/Icons";
import { screenC } from "@/lib/talking";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

/** After the lock (DEC-035): we work, the customer waits — until the pictures, then until the video. */
/** Tim 2026-12-04: say that a text comes to the phone number they gave, first for the pictures, then for the video. */
export async function MakingWait({ token, found, who, exit }: { token: string; found: Found; who: string; exit: string }) {
  const { project } = found;
  const account = project.accountId ? await db.account.findUnique({ where: { id: project.accountId }, select: { phone: true } }) : null;
  const tail = account?.phone.replace(/\D/g, "").slice(-4);
  const look = LOOKS[isLook(project.look) ? project.look : "watercolor"].label;
  const pictures = !project.picturesOkAt;
  const talking = project.videoKind === "talking";
  // screen C (C4): no scene pictures — the person card is made, then the customer's photos ("사진 넣기")
  const c = screenC(project);
  // ② before the reading: the scenes are being made (then the customer reads them)
  const beforeReading = talking && /^scen/.test(project.status);
  // Tim 2026-12-06: a fix of the finished video — by Tim (video_comment) or by the AI (redraw → the video again)
  const autoFixing = Boolean(project.videoComment && project.picturesOkAt) && ["collecting_assets", "assets_ready", "video_rendering"].includes(project.status);
  const checking = project.status === "video_comment" || autoFixing;
  // Tim 2026-12-06: the part of the request that is not a picture is not fixed here — the customer e-mails it
  const lastFix = autoFixing ? await db.event.findFirst({ where: { projectId: project.id, type: "video_comment" }, orderBy: { createdAt: "desc" } }) : null;
  const notPicture = Boolean((lastFix?.detail as { other?: string | null } | null)?.other);
  const cutting = project.status === "voice_cutting"; // DEC-042 D2: the Mac worker cuts the recordings per scene
  // UI 새 옷 (Tim 2026-12-05): a line icon, a short title and one line, the chosen look as three pictures,
  // where we are as four dots, and two plain lines.
  // Tim 2026-12-06: say roughly how long the pictures take (they start without Tim's approval now). Local runs:
  // the scene split ~3 min, about 10 pictures 5~7 min once the PC is up. Not shown when Tim has to look first.
  const late = project.status === "scenario_tim_review" || project.status === "scenario_failed";
  // Tim 2026-12-12: Tim looks at every scene picture first (gatePictures) — no "10~20분", "보통 하루 안에" instead
  const timLooking = project.status === "pictures_tim_review";
  const timGate = project.gatePictures && !talking && !c;
  const now = checking || !pictures ? 3 : beforeReading || /^scen/.test(project.status) ? 0 : 1;
  const track = c ? ["글 나누기", "영상 준비", "사진 넣기", "영상"] : ["글 나누기", "그림", "그림 확인", "영상"];
  const lookKey = isLook(project.look) ? project.look : "watercolor";
  return (
    <Shell who={who} step={3} back={exit} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      <Waiting
        icon={checking || timLooking ? "🔎" : cutting ? "✂" : !pictures ? "🎬" : "🎨"}
        title={checking ? "말씀하신 곳을 고치고 있어요" : timLooking ? "담당자가 장면 그림을 보고 있어요" : cutting ? "목소리를 나누고 있어요" : beforeReading ? "글을 장면으로 나누고 있어요" : pictures ? (c ? "말하는 모습을 준비하고 있어요" : talking ? "배경과 말하는 모습을 만들고 있어요" : "장면 그림을 그리고 있어요") : "영상을 만들고 있어요"}
        body={
          checking
            ? "다 되면 다시 알려 드려요."
            : timLooking
              ? "그림을 하나하나 보고, 이야기와 다른 것은 다시 그려서 보내 드려요."
            : cutting
              ? "장면마다 맞춰 나눠요. 그동안 그림도 그려요."
              : beforeReading
                ? project.narrationVoice === "self_original"
                  ? "처음 녹음을 장면마다 잘라 쓸 거예요."
                  : "다 되면 읽으실 대본을 보내 드려요."
                : pictures
                  ? c
                    ? "보내 주신 사진으로 말하는 모습을 만들어요. 다 되면 영상에 넣을 사진을 여쭤 볼게요."
                    : talking
                    ? "장면마다 배경과 말하는 모습을 만들어요."
                    : `고르신 ${look}으로 그려요.`
                  : talking
                    ? "말하는 모습에 자막과 목소리를 넣어요."
                    : `그림에 움직임과 ${customerVoice(project.narrationVoice) ? "고객님" : "성우"} 목소리를 넣어요.`
        }
      >
        {pictures && !talking && !checking && (
          <div className="k-scene3" aria-label={`고르신 ${look} 견본`}>
            {[1, 2, 3].map((n) => (
              <span key={n}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/looks/${lookKey}-${n}.jpg`} alt="" />
              </span>
            ))}
          </div>
        )}
        <ol className="k-track" aria-label={`지금 ${track[now]}`}>
          {track.map((t, i) => (
            <li key={t} className={i < now ? "done" : i === now ? "now" : ""}>
              <i />
              {t}
            </li>
          ))}
        </ol>
      </Waiting>
      <ul className="k-lines">
        <li>
          <Icon name="phone" />
          <span>
            다 되면 문자로 알려 드려요{tail ? <> (끝자리 <b>{tail}</b>)</> : ""}
          </span>
        </li>
        {pictures && !checking ? (
          <>
            <li>
              <Icon name="clock" />
              {late ? (
                "조금 늦어지고 있어요. 다 되면 바로 알려 드려요"
              ) : timLooking ? (
                <span>
                  담당자가 확인을 마치면 보내 드려요 (<b>보통 하루 안에</b>)
                </span>
              ) : timGate ? (
                <span>
                  그림을 그린 뒤 담당자가 하나하나 확인해서 보내 드려요 (<b>보통 하루 안에</b>)
                </span>
              ) : (
                <span>
                  장면이 나오기까지 <b>보통 10~20분</b>쯤 걸려요
                </span>
              )}
            </li>
            <li>
              <Icon name="check" />
              받으시면 {PICTURE_HOURS_WORD} 안에 봐 주세요
            </li>
            <li>
              <Icon name="redo" />
              그림은 장면마다 {MAX_AI_REDOS}번까지 고쳐 드려요
            </li>
          </>
        ) : (
          <>
            {autoFixing && (
              <li>
                <Icon name="clock" />
                <span>
                  고친 영상이 나오기까지 <b>보통 10~20분</b>쯤 걸려요
                </span>
              </li>
            )}
            {notPicture && (
              <li>
                <Icon name="pen" />
                <span>{notPictureText()}</span>
              </li>
            )}
            <li>
              <Icon name="film" />
              YouTube 제목·설명·썸네일도 드려요
            </li>
          </>
        )}
      </ul>
    </Shell>
  );
}
