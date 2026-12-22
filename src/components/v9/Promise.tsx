
import Link from "next/link";
import { helpEmail, helpPhone } from "@/lib/customer";
import { PHOTO_KEEP_DAYS, PICTURE_HOURS_WORD } from "@/lib/hours";
import { DIFFERENT_DAYS, KEEP_FILES_DAYS } from "@/lib/texts";
import { FIX_RULE } from "@/lib/extras";
import { CLIP_KEEP_DAYS } from "@/lib/clips/common";

/**
 * DEC-042 D6 (설계 1-6): people pay first, so the first page says who makes the videos and what we
 * promise, and /promise says it in seven plain lines. Every line is what the site really does:
 *   refund — lib/customer.ts canCancel (until the pictures start; a paid clips edit never) · fixes — MAX_AI_REDOS, PICTURE_HOURS,
 *   DIFFERENT_DAYS · photos — PHOTO_KEEP_DAYS (lib/photoGone.ts, the Mac worker) · files — KEEP_FILES_DAYS.
 * "AI 학습에 쓰지 않아요" is left out until Tim checks it against the AI services' own terms (설계 1-6 ※).
 * The maker's photo: put public/maker.jpg and it replaces the letter circle.
 */

export const MAKER = {
  name: "팀(Tim)",
  initial: "팀",
  says: "애틀랜타에서 어르신들의 이야기를 영상으로 남겨 드려요. 지금은 시범 서비스예요.",
};
/** When these promises were last changed (shown at the bottom of /promise). */
export const PROMISE_DATE = "2026년 12월 22일";

/** The seven lines of /promise: a bold lead and one plain sentence. */
export function promises(phone: string) {
  return [
    ["이야기 영상은 그림을 그리기 전에 전액 환불", "이야기 영상은 장면 그림을 그리기 시작하기 전에는 언제든 취소하실 수 있고, 내신 돈을 모두 돌려 드려요. 영상·사진 편집은 결제하시면 바로 시작해서 취소하실 수 없어요."],
    ["그림을 먼저 보여 드려요", `영상을 만들기 전에 장면 그림을 문자로 보여 드려요. ${PICTURE_HOURS_WORD} 안에 보시고 고치실 수 있어요. ${FIX_RULE}이에요.`],
    ["완성 뒤에도 고쳐 드려요", `확인하신 그림·이야기와 다르게 나온 곳(이름을 잘못 읽음, 자막 틀림 같은 것)은 ${DIFFERENT_DAYS}일 안에 말씀하시면 고쳐 드려요.`],
    ["말씀과 사진은 이 영상에만", "들려주신 이야기와 글, 보내 주신 사진은 고객님 영상을 만드는 데만 써요."],
    // 시니어 UI 3단계 (검토 우리의 약속): "그림 속 인물과 배경을 그리는 데만" was true of 이야기 그림 영상 only — in 내가 말하는
    // 영상 and 영상·사진 편집 the photos are in the video itself (lib/photoGone.ts; the clips' originals: CLIP_KEEP_DAYS)
    ["사진은 끝나면 지워요", `보내 주신 사진은 완성된 영상을 받으시고 ${PHOTO_KEEP_DAYS}일 뒤에 지워요. 편집하려고 올리신 영상과 사진은 영상을 받으시고 ${CLIP_KEEP_DAYS}일 뒤에 지워요. 완성된 영상에 들어간 장면은 영상에 그대로 남아요.`],
    ["영상의 주인은 고객님", `YouTube에 올릴지, 누구에게 보낼지는 고객님이 정하세요. 완성된 영상 파일은 ${KEEP_FILES_DAYS >= 365 ? "1년" : `${KEEP_FILES_DAYS}일`} 동안 [내 영상]에서 받아 가실 수 있어요.`],
    ["언제든 물어보세요", phone ? `궁금하시거나 어려우시면 ${phone}로 전화나 문자 주세요. 화면 위의 [도움]을 누르셔도 돼요.` : helpEmail() ? `궁금하시거나 어려우시면 ${helpEmail()}로 이메일 주세요. 화면 위의 [도움]을 누르셔도 돼요.` : "궁금하시거나 어려우시면 화면 위의 [도움]을 눌러 주세요. 담당자가 도와 드려요."],
  ] as const;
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
