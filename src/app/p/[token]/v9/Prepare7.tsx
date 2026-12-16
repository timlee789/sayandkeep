import { SheetButton } from "@/components/v9/Client";
import { Icon } from "@/components/v9/Icons";
import { dollars } from "@/lib/customer";
import { scriptPrice, type VideoKind } from "@/lib/price";
import { showMinutes } from "@/lib/story";
import type { Reader } from "@/lib/reader";
import { startVideo } from "../v9actions";
import { CheckThenGo, PhotoUpload } from "./Parts";
import { TalkVoice } from "./TalkVoice";

/**
 * 4 영상 준비 (DEC-043/044/045). Tim 2026-12-06: two cards with a sample picture — 애니메이션 영상 (그림 영상) and
 * 내가 들어가는 영상 (말하는 영상). A card opens a popup with the sample, what it needs and its price, and one
 * button that sets the kind and goes on to the payment:
 *   애니메이션 영상 — no photo, no box to tick (the main character is drawn from the story);
 *   내가 들어가는 영상 — one photo ([지금 찍기] [휴대폰에 있는 사진 고르기]), the voice (성우 picked at 3 or
 *   내 목소리) and a short consent box. The button reads the price: "$15 · 대본 3분 기준".
 * The voice and the script are no longer here: they stay in sight on the finished 3 대본 녹음 and 2 대본 수정 rows.
 */
export function Prepare7(props: { token: string; kind: VideoKind; sec: number; photoSrc: string | null; reader: Reader; narrator: string | null; paid: boolean; fixed?: boolean; direct?: boolean; pilot?: boolean }) {
  const { token, kind, sec, paid } = props;
  const KINDS: { k: VideoKind; name: string; line: string; img: string; video: string }[] = [
    { k: "pictures", name: "이야기 그림 영상", line: "장면마다 그림으로 이야기를 보여 드려요", img: "/samples/story-v2.jpg", video: "/samples/story-v2.mp4" },
    { k: "talking", name: "내가 말하는 영상", line: "내 사진이 내 목소리로 이야기해요", img: "/samples/talk-v2.jpg", video: "/samples/talk-v2.mp4" },
  ];
  // paid already (older stories), or picked on the main page (Tim 2026-12-11: the steps follow the service): the kind is fixed
  const one = paid || props.fixed;
  const shown = one ? KINDS.filter((x) => x.k === kind) : KINDS;

  const body = (x: (typeof KINDS)[number], direct = false) => {
    const price = scriptPrice(x.k, sec);
    // Tim 2026-12-06: the button itself says the price ("$15 · 대본 3분 기준"); no line above it, no refund line
    // A4 (Tim 2026-12-13): a pilot customer pays nothing — no price on the button
    const pay = paid ? "이대로 만들어 주세요" : props.pilot ? "다음 · 무료로 시작하기" : `${dollars(price.cents)} · 대본 ${showMinutes(price.sec)} 기준`;
    if (x.k === "pictures") {
      return (
        <>
          <h3>{x.name}</h3>
          <video className="k-kind-video" src={x.video} poster={x.img} controls playsInline preload="none" />
          <p style={{ margin: "10px 0 0" }}>장면마다 그림으로 이야기를 보여 드려요. 사진은 필요 없어요.</p>
          <div style={{ marginTop: 14 }}>
            <CheckThenGo action={startVideo.bind(null, token, "pictures")} label={pay} />
          </div>
        </>
      );
    }
    // C5 (Tim 2026-12-13): no face photo yet → no button (the server refused it with a message the customer could not see)
    const go = props.photoSrc ? (
      <CheckThenGo action={startVideo.bind(null, token, "talking")} box="제 사진으로 AI가 말하는 영상을 만드는 데 동의해요. 실제와 조금 다를 수 있어요." label={pay} />
    ) : (
      <p className="k-mute" style={{ textAlign: "center" }}>얼굴 사진을 올리시면 다음으로 갈 수 있어요.</p>
    );
    return (
      <>
        {!direct && (
          <>
            <h3>{x.name}</h3>
            <video className="k-kind-video" src={x.video} poster={x.img} controls playsInline preload="none" />
            <p style={{ margin: "10px 0 0" }}>내 사진 한 장으로, 영상 속 내가 이야기해요.</p>
          </>
        )}
        <p className="k-label" style={{ marginTop: 16 }}>얼굴 사진 한 장</p>
        {/* C2·C5 (Tim 2026-12-13): what a good face photo is, and where the other photos go */}
        <ul className="k-points" style={{ marginTop: 6 }}>
          <li>얼굴이 정면으로 잘 보이게, 혼자 찍은 사진이 좋아요.</li>
          <li>선글라스·마스크·모자는 피해 주세요.</li>
          <li>가족·풍경 같은 다른 사진은 여기가 아니라, 말하는 모습이 준비된 뒤 [사진 넣기]에서 올려요.</li>
        </ul>
        {props.photoSrc ? (
          <>
            <div className="k-pickd">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="k-opt-img" src={props.photoSrc} alt="올리신 사진" />
              <span className="k-opt-t">
                <b>이 사진이 이야기해요</b>
              </span>
            </div>
            <details className="k-fold">
              <summary>얼굴 사진 바꾸기</summary>
              <PhotoUpload token={token} look />
            </details>
          </>
        ) : (
          <PhotoUpload token={token} look />
        )}
        {/* Tim 2026-12-06: 성우 picked at 3 대본 녹음 → go on with that 성우, or 내 목소리 → [내 목소리로 녹음하기] */}
        {props.reader === "typecast" && props.narrator && !paid ? (
          <TalkVoice token={token} narrator={props.narrator} pay={go} />
        ) : (
          <div style={{ marginTop: 14 }}>{go}</div>
        )}
      </>
    );
  };

  // Tim 2026-12-11 이야기 넣기: the kind was picked on the main page — no question, only what is still needed (the photo) and the payment
  if (props.direct) {
    const x = KINDS.find((k) => k.k === kind)!;
    return (
      <>
        <h1>{kind === "talking" ? "얼굴 사진 한 장을 올려 주세요" : props.pilot ? "만들기 시작해요" : "결제하고 만들기 시작해요"}</h1>
        <p className="k-mute" style={{ margin: 0 }}>영상 속에서 이 사진이 내 목소리로 이야기해요.</p>
        {body(x, true)}
      </>
    );
  }

  return (
    <>
      <h1>{one ? "이대로 만들까요?" : "어떤 영상으로 할까요?"}</h1>
      {shown.map((x) => (
        <SheetButton
          key={x.k}
          className={`k-kind${x.k === kind ? " on" : ""}`}
          label={
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={x.img} alt="" />
              <span className="k-kind-t">
                <b>{x.name}</b>
                <span>{x.line}</span>
              </span>
              <span className="k-opt-end">
                <Icon name={x.k === kind ? "check" : "chev"} />
              </span>
            </>
          }
        >
          {body(x)}
        </SheetButton>
      ))}
    </>
  );
}
