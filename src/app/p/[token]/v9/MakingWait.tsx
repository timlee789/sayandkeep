import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell, Waiting } from "@/components/v9/Shell";
import { LOOKS, isLook } from "@/lib/look";
import { customerVoice } from "@/lib/reader";
import { fixRuleFor } from "@/lib/extras";
import { AutoRefresh } from "@/components/v9/Recorder";
import { PICTURE_HOURS_WORD } from "@/lib/hours";
import { notPictureText } from "@/lib/videoFix";
import { Icon } from "@/components/v9/Icons";
import { screenC } from "@/lib/talking";
import { serviceTag } from "@/lib/services";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

/** After the lock (DEC-035): we work, the customer waits — until the pictures, then until the video. */
/** Tim 2026-12-04: say that a text comes to the phone number they gave, first for the pictures, then for the video. */
export async function MakingWait({ token, found, who, exit }: { token: string; found: Found; who: string; exit: string }) {
  const { project } = found;
  const account = project.accountId ? await db.account.findUnique({ where: { id: project.accountId }, select: { phone: true, pilotFree: true } }) : null;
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
  // Tim 2026-12-12: Tim looks at every scene picture first (gatePictures). The customer is not told about Tim's
  // look, only: the pictures come within 24 hours, and the video is made once they approve them.
  const timGate = project.gatePictures && !talking && !c;
  // Tim 2026-12-15: the first wait says first when it comes, then the text message (both were on the pay page)
  const drawing = pictures && !checking;
  const textLine = (
    <li>
      <Icon name="phone" />
      <span>
        {/* A2 (Tim 2026-12-13): the texts are sent by Tim by hand — the screen itself changes when it is ready */}
        {drawing ? "다 되면 이 사이트 화면에 나오고, 문자로도 알려 드려요" : "다 되면 이 화면이 저절로 바뀌어요. 닫으셨으면 문자로도 알려 드려요"}
        {tail ? <> (끝자리 <b>{tail}</b>)</> : ""}
      </span>
    </li>
  );
  const lookKey = isLook(project.look) ? project.look : "watercolor";
  return (
    <Shell who={who} service={serviceTag(found.project)} step={3} back={exit} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      {/* A2 (Tim 2026-12-13): the screen moves on by itself when the pictures or the video are ready */}
      <AutoRefresh every={15000} />
      <Waiting
        icon={checking ? "🔎" : cutting ? "✂" : !pictures ? "🎬" : "🎨"}
        title={checking ? "말씀하신 곳을 고치고 있어요" : cutting ? "목소리를 나누고 있어요" : beforeReading ? "글을 장면으로 나누고 있어요" : pictures ? (c ? "말하는 모습을 준비하고 있어요" : talking ? "배경과 말하는 모습을 만들고 있어요" : "장면 그림을 그리고 있어요") : "영상을 만들고 있어요"}
        body={
          checking
            ? "다 되면 다시 알려 드려요."
            : cutting
              ? c || talking
                ? "장면마다 맞춰 나눠요."
                : "장면마다 맞춰 나눠요. 그동안 그림도 그려요."
              : beforeReading
                ? project.narrationVoice === "self_original"
                  ? "처음 녹음을 장면마다 잘라 쓸 거예요."
                  : "다 되면 읽으실 대본을 보내 드려요."
                : pictures
                  ? c
                    ? "보내 주신 사진으로 말하는 모습을 만들어요. 다 되면 영상에 넣을 사진을 여쭤 볼게요."
                    : talking
                    ? "장면마다 배경과 말하는 모습을 만들어요."
                    : `이야기에 맞는 장면을 ${look}으로 그려요.` /* B5 (Tim 2026-12-13): the customer did not pick it */
                  : talking
                    ? "말하는 모습에 자막과 목소리를 넣어요."
                    : `그림에 움직임과 ${customerVoice(project.narrationVoice) ? "고객님" : "성우"} 목소리를 넣어요.`
        }
      >
        {pictures && !talking && !checking && (
          <div className="k-scene3" aria-label={`${look} 견본`}>
            {[1, 2, 3].map((n) => (
              <span key={n}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/looks/${lookKey}-${n}.jpg`} alt="" />
              </span>
            ))}
          </div>
        )}
      </Waiting>
      {/* 시니어 UI 2단계 (검토 장면 그림 기다림): one line — when; the rest behind [자세히] */}
      {pictures && !checking ? (
        <>
          <ul className="k-lines">
            <li>
              <Icon name="clock" />
              {late ? (
                "조금 늦어지고 있어요. 다 되면 바로 알려 드려요"
              ) : timGate ? (
                <span>
                  <b>24시간 안에</b> 장면 그림을 먼저 보여 드려요. 보시고 승인하시면 영상을 만들어요
                </span>
              ) : (
                <span>
                  {c ? "말하는 모습이" : talking ? "장면이" : "장면 그림이"} 나오기까지 <b>보통 10~20분</b>쯤 걸려요
                </span>
              )}
            </li>
          </ul>
          <details className="k-fold">
            <summary>자세히</summary>
            <ul className="k-lines">
              {!drawing && textLine}
              <li>
                <Icon name="check" />
                받으시면 {PICTURE_HOURS_WORD} 안에 봐 주세요
              </li>
              {drawing && textLine}
              <li>
                <Icon name="redo" />
                {fixRuleFor(Boolean(account?.pilotFree))}
              </li>
            </ul>
          </details>
        </>
      ) : (
        <ul className="k-lines">
          {!drawing && textLine}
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
            완성되면 휴대폰에 저장하실 수 있어요
          </li>
        </ul>
      )}
    </Shell>
  );
}
