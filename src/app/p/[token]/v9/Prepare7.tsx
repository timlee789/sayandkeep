import Link from "next/link";
import { Submit, SheetButton } from "@/components/v9/Client";
import { Icon } from "@/components/v9/Icons";
import { dollars } from "@/lib/customer";
import { scriptPrice, type VideoKind } from "@/lib/price";
import { showMinutes } from "@/lib/story";
import { VOICES, voiceFile } from "@/lib/voices";
import type { Reader } from "@/lib/reader";
import { lookWords, lockLook, pickKind, pickVoice } from "../v9actions";
import { CheckThenGo, PhotoUpload, WordsSheet } from "./Parts";

const READER_NAME: Record<Reader, string> = { typecast: "성우가 읽어요", self_original: "제 목소리 그대로", self_read: "제가 다시 읽을게요" };

/**
 * 4 영상 준비 (DEC-043/044/045, 견본 v09): 그림 영상 or 말하는 영상 · 내 사진 · 동의 · 값 · [💳 $N 내고 시작].
 * Every picture video is animation (no look to pick). The price is the script length (3 to 10 minutes).
 */
export function Prepare7(props: {
  token: string;
  pid: string;
  kind: VideoKind;
  sec: number;
  title: string;
  text: string[];
  photoSrc: string | null;
  lookWords: string | null;
  reader: Reader;
  readerOptions: number;
  voicePick: string | null;
  paid: boolean;
}) {
  const { token, kind, sec } = props;
  const price = scriptPrice(kind, sec);
  const tile = (k: VideoKind, name: string, line: string) => {
    const on = k === kind;
    return (
      <form action={pickKind.bind(null, token, k)}>
        <button className={`k-opt${on ? " on" : ""}`} aria-pressed={on} style={{ marginTop: 10 }}>
          <span className="k-opt-ic">
            <Icon name={k === "talking" ? "person" : "brush"} />
          </span>
          <span className="k-opt-t">
            <b>{name}</b>
            <span>
              {line} · {dollars(scriptPrice(k, sec).cents)}
            </span>
          </span>
          <span className="k-opt-end">{on ? <Icon name="check" /> : null}</span>
        </button>
      </form>
    );
  };
  return (
    <>
      <h1>어떤 영상으로 할까요?</h1>
      {tile("pictures", "그림 영상", "애니메이션")}
      {tile("talking", "말하는 영상", "내 사진이 말해요")}

      <p className="k-label" style={{ marginTop: 20 }}>내 사진</p>
      {props.photoSrc ? (
        <div className="k-pickd">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="k-opt-img" src={props.photoSrc} alt="올리신 사진" />
          <span className="k-opt-t">
            <b>{kind === "talking" ? "이 사진이 말해요" : "이 사진을 보고 그려요"}</b>
          </span>
          <SheetButton label="바꾸기" className="k-tlink">
            <h3>다른 사진 올리기</h3>
            <PhotoUpload token={token} look />
          </SheetButton>
        </div>
      ) : (
        <>
          <PhotoUpload token={token} look />
          {kind === "pictures" &&
            (props.lookWords ? (
              <p className="k-mute" style={{ marginTop: 8 }}>사진 대신 말씀하신 모습으로 그려요.</p>
            ) : (
              <div style={{ marginTop: 10 }}>
                <WordsSheet
                  token={token}
                  pid={props.pid}
                  label="사진이 없어요 · 말로 할게요"
                  title="어떤 모습이신지 말씀해 주세요"
                  hint="예: 일흔 살, 짧은 흰머리, 금테 안경"
                  act={lookWords.bind(null, token)}
                />
              </div>
            ))}
        </>
      )}

      <div className="k-pickd" style={{ marginTop: 16 }}>
        <span className="k-opt-ic">
          <Icon name="mic" />
        </span>
        <span className="k-opt-t">
          <b>{READER_NAME[props.reader]}</b>
        </span>
        {props.readerOptions > 1 && <Link href={`/p/${encodeURIComponent(token)}?reader=1`}>바꾸기</Link>}
      </div>
      {props.reader === "typecast" && VOICES.length > 0 && (
        <div className="k-stack" style={{ marginTop: 8 }}>
          {VOICES.map((v) => (
            <div key={v.key} className={`k-voice${props.voicePick === v.key ? " on" : ""}`}>
              <div>
                <b>{v.name}</b> <span className="k-mute k-small">{v.says}</span>
              </div>
              <audio controls preload="none" src={voiceFile(v)} aria-label={`${v.name} 목소리 듣기`} />
              {props.voicePick === v.key ? (
                <span className="k-ok-tag">✓ 골랐어요</span>
              ) : (
                <form action={pickVoice.bind(null, token, v.key)}>
                  <Submit className="k-btn k-white">이 목소리로 할게요</Submit>
                </form>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="k-pickd">
        <span className="k-opt-ic">
          <Icon name="book" />
        </span>
        <span className="k-opt-t">
          <b>{props.title}</b>
          <span>대본 {showMinutes(sec)}쯤</span>
        </span>
        <SheetButton label="보기" className="k-tlink">
          <h3>{props.title}</h3>
          <div className="k-text">
            {props.text.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        </SheetButton>
      </div>

      {!props.paid && (
        <p className="k-time" style={{ fontSize: "calc(var(--fs) * .9)" }}>
          <b>{dollars(price.cents)}</b> · 대본 {showMinutes(price.sec)} 기준
        </p>
      )}
      <div style={{ marginTop: 14 }}>
        <CheckThenGo
          action={lockLook.bind(null, token)}
          box={
            kind === "talking"
              ? "제 사진으로 AI가 제 얼굴이 제 목소리에 맞춰 말하는 모습을 만든다는 것을 알고 동의해요."
              : "그림 속 주인공은 저를 참고해 그린 그림이라 실제와 똑같지 않을 수 있어요."
          }
          label={props.paid ? "이대로 만들어 주세요" : `💳 ${dollars(price.cents)} 내고 시작`}
        />
      </div>
      {!props.paid && <p className="k-mute" style={{ textAlign: "center", marginTop: 8 }}>그림이 나오기 전엔 언제든 전액 돌려 드려요</p>}
    </>
  );
}
