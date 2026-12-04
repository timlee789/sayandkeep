import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell, Waiting, type Back } from "@/components/v9/Shell";
import { SheetButton, Submit } from "@/components/v9/Client";
import { AutoRefresh } from "@/components/v9/Recorder";
import { LOOK_KEYS, LOOKS, isLook } from "@/lib/look";
import { readSeconds, showMinutes } from "@/lib/story";
import { backToPhoto, backToStyle, lockLook, lookWords, pickLook } from "../v9actions";
import { CheckThenGo, PhotoUpload, WordsSheet } from "./Parts";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

/**
 * Design v4 ① (DEC-034~037), after the text is confirmed:
 *   A4s 그림체 고르기 → A5 사진 한 장 (또는 말로 모습) → A7 최종 확인 · 잠금.
 * Wording: COPY-주인공닮음-기대안내 v2. After A7 the customer is asked nothing until the video.
 */
export async function LookStage({ token, found, who, exit }: { token: string; found: Found; who: string; exit: string }) {
  const { project } = found;
  const back: Back = project.status === "look_photo" ? backToStyle.bind(null, token) : project.status === "look_confirm" ? backToPhoto.bind(null, token) : exit;
  const frame = (children: React.ReactNode, foot?: React.ReactNode) => (
    <Shell who={who} step={2} foot={foot} back={back} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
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
        <p className="k-mute k-small" style={{ marginTop: 12 }}>사진은 그림 속 주인공을 그리는 데만 쓰고, 영상을 받으신 뒤 지워요. 다른 곳에 쓰거나 보여 드리지 않아요.</p>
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

  // A7 최종 확인 · 잠금
  if (project.status === "look_confirm") {
    const [draft, photo] = await Promise.all([
      db.draft.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } }),
      project.lookPhotoId ? db.showing.findFirst({ where: { id: project.lookPhotoId, projectId: project.id } }) : null,
    ]);
    const look = isLook(project.look) ? project.look : "watercolor";
    const text = draft?.paragraphs.map((p) => p.text) ?? [];
    const sec = readSeconds(text.join(" "));
    return frame(
      <>
        <h1>이대로 만들까요?</h1>
        <p className="k-mute" style={{ margin: 0 }}>마지막으로 한 번 보시고 [이대로 만들어 주세요]를 눌러 주세요.</p>
        <div className="k-sum">
          <div className="k-sum-row">
            <span>
              <b>이야기 글</b>
              {draft?.title || project.topic} · 읽으면 {showMinutes(sec)}쯤
            </span>
            <SheetButton label="보기" className="k-link">
              <h3>{draft?.title || project.topic}</h3>
              <div className="k-text">
                {text.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            </SheetButton>
          </div>
          <div className="k-sum-row">
            <span>
              <b>그림체</b>
              {LOOKS[look].label}
            </span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/looks/${look}-1.jpg`} alt="" style={{ width: 112, height: 63 }} />
          </div>
          <div className="k-sum-row">
            <span>
              <b>그림 속 주인공</b>
              {photo ? "올려 주신 사진을 참고해요" : `말씀하신 모습으로 그려요: ‘${(project.lookWords ?? "").slice(0, 60)}${(project.lookWords ?? "").length > 60 ? "…" : ""}’`}
            </span>
            {photo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/file/showing/${photo.id}?t=${encodeURIComponent(token)}`} alt="올리신 사진" />
            )}
          </div>
          <div className="k-sum-row">
            <span>
              <b>목소리</b>
              성우 목소리로 읽어 드려요
            </span>
          </div>
        </div>
        <div className="k-note">
          <b>이렇게 해 드려요</b>
          이 뒤로는 저희가 만들어요. 다 되면 문자로 알려 드려요. 완성 영상에서 가벼운 수정 1번(그림 한 장 다시, 자막, 읽는 발음)을 해 드려요.{" "}
          얼굴을 사진과 똑같이 바꿔 달라는 요청은 수정에 들어가지 않아요. 영상을 보내 드리고 7일 동안 말씀이 없으시면 좋다고 보고 마무리해요.
        </div>
      </>,
      <CheckThenGo
        action={lockLook.bind(null, token)}
        box="그림 속 주인공은 저를 참고해 그린 그림이고, 실제 얼굴과 똑같지 않을 수 있다는 것을 알아요."
        label="이대로 만들어 주세요"
      />,
    );
  }
  return frame(<><AutoRefresh /><Waiting title="잠시만 기다려 주세요" /></>);
}

/** After the lock (DEC-035): one waiting screen until the finished video. */
export function MakingWait({ token, found, who, exit }: { token: string; found: Found; who: string; exit: string }) {
  const { project } = found;
  return (
    <Shell who={who} step={3} back={exit} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      <Waiting
        icon="🎨"
        title="영상을 만들고 있어요"
        body={
          <>
            고르신 {LOOKS[isLook(project.look) ? project.look : "watercolor"].label}으로 장면을 그리고, 성우 목소리로 읽어 영상으로 엮어요.
            <br />
            담당자가 확인한 뒤 다 되면 문자로 알려 드려요. 더 하실 일은 없어요.
          </>
        }
      />
    </Shell>
  );
}
