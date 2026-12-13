import { existsSync } from "node:fs";
import path from "node:path";
import Link from "next/link";
import { helpEmail, helpPhone } from "@/lib/customer";
import { PICTURE_HOURS_WORD } from "@/lib/hours";
import { DIFFERENT_DAYS, KEEP_FILES_DAYS } from "@/lib/texts";
import { FIX_RULE } from "@/lib/extras";

/**
 * DEC-042 D6 (설계 1-6): people pay first, so the first page says who makes the videos and what we
 * promise, and /promise says it in seven plain lines. Every line is what the site really does:
 *   refund — lib/customer.ts canCancel (until the pictures start) · fixes — MAX_AI_REDOS, PICTURE_HOURS,
 *   DIFFERENT_DAYS · photos — lib/photoGone.ts (deleted when the finished video goes out, lib/youtube.ts) · files — KEEP_FILES_DAYS.
 * "AI 학습에 쓰지 않아요" is left out until Tim checks it against the AI services' own terms (설계 1-6 ※).
 * The maker's photo: put public/maker.jpg and it replaces the letter circle.
 */

export const MAKER = {
  name: "팀(Tim)",
  initial: "팀",
  says: "애틀랜타에서 어르신들의 이야기를 영상으로 남겨 드려요. 지금은 시범 서비스예요.",
};
/** When these promises were last changed (shown at the bottom of /promise). */
export const PROMISE_DATE = "2026년 12월 12일"; // Tim 2026-12-12: the one fix rule

const makerPhoto = () => existsSync(path.join(process.cwd(), "public", "maker.jpg"));

/** The seven lines of /promise: a bold lead and one plain sentence. */
export function promises(phone: string) {
  return [
    ["그림을 그리기 전에는 전액 환불", "장면 그림을 그리기 시작하기 전에는 언제든 취소하실 수 있고, 내신 돈을 모두 돌려 드려요."],
    ["그림을 먼저 보여 드려요", `영상을 만들기 전에 장면 그림을 문자로 보여 드려요. ${PICTURE_HOURS_WORD} 안에 보시고 고치실 수 있어요. ${FIX_RULE}이에요.`],
    ["완성 뒤에도 고쳐 드려요", `확인하신 그림·이야기와 다르게 나온 곳(이름을 잘못 읽음, 자막 틀림 같은 것)은 ${DIFFERENT_DAYS}일 안에 말씀하시면 고쳐 드려요.`],
    ["말씀과 사진은 이 영상에만", "들려주신 이야기와 글, 보내 주신 사진은 고객님 영상을 만드는 데만 써요."],
    ["사진은 끝나면 지워요", "보내 주신 사진은 영상이 완성되면 지워요. 그림 속 인물과 배경을 그리는 데만 써요."],
    ["영상의 주인은 고객님", `YouTube에 올릴지, 누구에게 보낼지는 고객님이 정하세요. 완성된 영상 파일은 ${KEEP_FILES_DAYS >= 365 ? "1년" : `${KEEP_FILES_DAYS}일`} 동안 영상 리스트에서 받아 가실 수 있어요.`],
    ["언제든 물어보세요", phone ? `궁금하시거나 어려우시면 ${phone}로 전화나 문자 주세요. 화면 위의 [도움]을 누르셔도 돼요.` : helpEmail() ? `궁금하시거나 어려우시면 ${helpEmail()}로 이메일 주세요. 화면 위의 [도움]을 누르셔도 돼요.` : "궁금하시거나 어려우시면 화면 위의 [도움]을 눌러 주세요. 담당자가 도와 드려요."],
  ] as const;
}

/** First page, right under the service cards: three promises in one line. */
export function PromiseStrip() {
  const phone = helpPhone();
  return (
    <ul className="promise-strip" aria-label="약속">
      <li>
        <span aria-hidden>✓</span> 그림 그리기 전에는 <b>전액 환불</b>
      </li>
      <li>
        <span aria-hidden>✓</span> 사진은 영상에만 쓰고 <b>끝나면 지워요</b>
      </li>
      <li>
        <span aria-hidden>✓</span> 궁금하면{" "}
        {phone ? (
          <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>
            <b>전화 {phone}</b>
          </a>
        ) : (
          <b>[도움]을 눌러 물어보세요</b>
        )}
      </li>
    </ul>
  );
}

/** First page: who makes the videos. */
export function MakerCard() {
  return (
    <section className="maker" aria-label="만든 사람">
      {makerPhoto() ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="maker-pic" src="/maker.jpg" alt={`만든 사람 ${MAKER.name}`} />
      ) : (
        <span className="maker-pic" aria-hidden>
          {MAKER.initial}
        </span>
      )}
      <div>
        <p className="maker-who">
          만든 사람 · <b>{MAKER.name}</b>
        </p>
        <p className="maker-says">{MAKER.says}</p>
        <Link className="maker-link" href="/promise">
          우리의 약속 보기 ›
        </Link>
      </div>
    </section>
  );
}

/** First page, the very bottom. */
export function LandingFoot() {
  const phone = helpPhone();
  const email = helpEmail();
  return (
    <footer className="foot">
      <Link href="/promise">우리의 약속</Link>
      <span aria-hidden>·</span>
      <Link href="/price">가격</Link>
      <span aria-hidden>·</span>
      <Link href="/privacy">개인정보 안내</Link>
      {email && (
        <>
          <span aria-hidden>·</span>
          <a href={`mailto:${email}`}>{email}</a>
        </>
      )}
      {phone && (
        <>
          <span aria-hidden>·</span>
          <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>전화 {phone}</a>
        </>
      )}
      <span className="foot-c">© 2026 SayAndKeep</span>
    </footer>
  );
}
