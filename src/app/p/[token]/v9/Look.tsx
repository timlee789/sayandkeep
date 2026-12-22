import type { resolveToken } from "@/lib/access";
import { Shell, Waiting, type Back } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import { AutoRefresh } from "@/components/v9/Recorder";
import { LOOK_KEYS, LOOKS } from "@/lib/look";
import { backToPhoto, backToStyle, lookWords, pickLook } from "../v9actions";
import { PhotoUpload, WordsSheet } from "./Parts";
import { LookConfirm } from "./LookConfirm";
import { serviceTag } from "@/lib/services";
import { PHOTO_KEEP_DAYS } from "@/lib/hours";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

/**
 * Design v4 ① (DEC-034~037), after the text is confirmed:
 *   A4s 그림체 고르기 → A5 사진 한 장 (또는 말로 모습) → A7 최종 확인 · 잠금.
 * Wording: COPY-주인공닮음-기대안내 v2. After A7 the customer is asked nothing until the video.
 */
export async function LookStage({ token, found, who, exit, sp }: { token: string; found: Found; who: string; exit: string; sp?: Record<string, string | string[] | undefined> }) {
  const { project } = found;
  const talking = project.videoKind === "talking"; // DEC-038 ② 말하는 영상: no style, the photo is required
  const back: Back =
    project.status === "look_photo" ? (talking ? exit : backToStyle.bind(null, token)) : project.status === "look_confirm" ? backToPhoto.bind(null, token) : exit;
  const frame = (children: React.ReactNode, foot?: React.ReactNode) => (
    <Shell who={who} service={serviceTag(found.project)} step={2} foot={foot} back={back} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      {children}
    </Shell>
  );

  // A4s 그림체 고르기
  if (project.status === "look_style") {
    return frame(
      <>
        <h1>어떤 그림으로 만들까요?</h1>
        <p className="k-mute" style={{ margin: 0 }}>영상의 모든 장면을 고르신 그림체로 그려요. 아래는 견본 이야기예요.</p>
        {LOOK_KEYS.map((k) => (
          <form key={k} action={pickLook.bind(null, token, k)}>
            <button className={`k-look${project.look === k ? " on" : ""}`} aria-label={`${LOOKS[k].label} 고르기`}>
              <div className="k-look-grid">
                {[1, 2, 3, 4].map((n) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={n} src={`/looks/${k}-${n}.jpg`} alt="" loading={n > 2 ? "lazy" : undefined} />
                ))}
              </div>
              <div className="k-look-name">
                <span>{LOOKS[k].label}</span>
                <small>{LOOKS[k].says}</small>
              </div>
              <span className="k-btn k-primary" style={{ marginTop: 8 }}>이 그림으로 할게요</span>
            </button>
          </form>
        ))}
        <p className="k-note">
          그림체마다 얼굴을 그리는 방식이 달라요. <b style={{ display: "inline", fontSize: "inherit" }}>수채화</b>는 부드럽고 단순하게,{" "}
          <b style={{ display: "inline", fontSize: "inherit" }}>애니메이션</b>은 조금 더 자세하게 그려요.
        </p>
        <form action={pickLook.bind(null, token, "watercolor")} style={{ marginTop: 10 }}>
          <Submit className="k-link">잘 모르겠어요, 추천대로 해 주세요 (수채화)</Submit>
        </form>
      </>,
    );
  }

  // ② A5: the photo that will speak (required)
  if (project.status === "look_photo" && talking) {
    return frame(
      <>
        <h1>말하는 모습으로 만들 사진 한 장을 올려 주세요</h1>
        <p className="k-mute" style={{ margin: 0 }}>혼자 찍은 사진, 얼굴이 정면으로 잘 보이고, 가슴까지 나오면 가장 좋아요.</p>
        <div className="k-note">
          이 사진으로 고객님 얼굴이 고객님 목소리에 맞춰 <b style={{ display: "inline", fontSize: "inherit" }}>입을 움직이며 말하는 모습</b>을 AI로 만들어요. 영상 오른쪽 아래 흰 네모 안에 나와요.
          <br />
          배경은 지워서 흰색으로 바꾸고, 흑백 사진이면 컬러로 바꿔요.
        </div>
        <div style={{ marginTop: 14 }}>
          <PhotoUpload token={token} look />
        </div>
        <p className="k-mute k-small" style={{ marginTop: 12 }}>
          사진은 이 영상을 만드는 데만 쓰고, 영상을 받으시고 {PHOTO_KEEP_DAYS}일 뒤에 지워요. 다른 곳에 쓰거나 보여 드리지 않아요. 선글라스나 모자로 얼굴이 가려진 사진, 여러 사람이 나온 사진은 잘 안 돼요.
        </p>
      </>,
    );
  }

  // A5 사진 한 장
  if (project.status === "look_photo") {
    return frame(
      <>
        <h1>얼굴이 잘 보이는 사진 한 장을 올려 주세요</h1>
        <p className="k-mute" style={{ margin: 0 }}>혼자 찍은 사진, 정면, 평소에 안경을 쓰시면 쓴 채로요.</p>
        <div className="k-note">
          사진을 보고 머리 모양, 얼굴형, 옷차림을 참고해 그림 속 주인공을 그려요. 얼굴이 크게 나오는 장면에서 사진을 참고해요.{" "}
          <b style={{ display: "inline", fontSize: "inherit" }}>사진처럼 똑같이 그리지는 않아요.</b>
        </div>
        <div style={{ marginTop: 14 }}>
          <PhotoUpload token={token} look />
        </div>
        <p className="k-mute k-small" style={{ marginTop: 12 }}>사진은 그림 속 주인공을 그리는 데만 쓰고, 영상을 받으시고 {PHOTO_KEEP_DAYS}일 뒤에 지워요. 다른 곳에 쓰거나 보여 드리지 않아요.</p>
        <div className="k-sum" style={{ marginTop: 18 }}>
          <p style={{ margin: 0, fontWeight: 700 }}>사진이 없으신가요?</p>
          <p className="k-mute k-small" style={{ margin: "4px 0 10px" }}>
            사진이 없어도 괜찮아요. 나이, 머리 모양과 색, 안경, 자주 입는 옷을 말씀해 주세요. 말씀으로 그리면 분위기가 비슷한 정도예요.
          </p>
          <WordsSheet
            token={token}
            pid={project.id}
            label="🎤 제 모습을 말로 할게요"
            title="어떤 모습이신지 말씀해 주세요"
            hint="예: 일흔 살, 짧은 흰머리, 금테 안경, 자주 입는 옷은 회색 조끼"
            act={lookWords.bind(null, token)}
          />
        </div>
      </>,
    );
  }

  // A7 최종 확인 · 잠금 (LookConfirm.tsx)
  if (project.status === "look_confirm") return <LookConfirm token={token} found={found} who={who} exit={exit} sp={sp} frame={frame} />;
  return frame(<><AutoRefresh /><Waiting title="잠시만 기다려 주세요" /></>);
}
