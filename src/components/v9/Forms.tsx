"use client";

import { useActionState } from "react";
import { askChild, askCode, checkCode, useCoupon, type FormState } from "@/app/start/actions";
import { Submit } from "./Client";

function Err({ s }: { s: FormState }) {
  return s?.error ? <p className="k-warn" role="alert">{s.error}</p> : null;
}

export function PhoneForm({ back, testMode = false }: { back: boolean; testMode?: boolean }) {
  const [s, act] = useActionState(askCode, null);
  return (
    <form action={act} className="k-stack">
      {back && <input type="hidden" name="back" value="1" />}
      <input className="k-input" name="phone" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="(404) 555-0123" aria-label="전화번호" required autoFocus />
      <Err s={s} />
      <p className="k-mute" style={{ margin: "4px 0 8px" }}>
        비밀번호는 없어요.
        <br />
        {testMode ? "시험 기간이라 문자 없이 바로 들어가요." : "문자로 확인 번호를 보내 드려요."}
      </p>
      <Submit>{testMode ? "들어가기" : "문자로 확인 번호 받기"}</Submit>
    </form>
  );
}

export function CodeForm() {
  const [s, act] = useActionState(checkCode, null);
  return (
    <form action={act} className="k-stack">
      <input className="k-input" style={{ letterSpacing: 10, fontSize: "calc(var(--fs) * 1.5)" }} name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}" placeholder="______" aria-label="확인 번호 6자리" required autoFocus />
      <Err s={s} />
      <p className="k-mute" style={{ margin: "4px 0 8px" }}>문자가 오면 번호가 저절로 들어가요.</p>
      <Submit>확인</Submit>
    </form>
  );
}

export function CouponForm() {
  const [s, act] = useActionState(useCoupon, null);
  return (
    <form action={act} className="k-stack">
      <h3>받으신 번호를 넣어 주세요</h3>
      <input className="k-input" name="code" autoCapitalize="characters" placeholder="ABCD-1234" aria-label="쿠폰 번호" required />
      <p className="k-mute" style={{ margin: 0 }}>교회나 단체에서 받으신 번호예요.</p>
      <Err s={s} />
      <Submit>확인</Submit>
    </form>
  );
}

export function ChildForm() {
  const [s, act] = useActionState(askChild, null);
  return (
    <form action={act} className="k-stack">
      <h3>자녀분 전화번호</h3>
      <input className="k-input" name="phone" type="tel" inputMode="numeric" placeholder="(678) 555-0188" aria-label="자녀분 전화번호" required />
      <p className="k-mute" style={{ margin: 0 }}>결제 링크를 문자로 보내 드려요. 자녀분이 내시면 바로 시작하실 수 있어요.</p>
      <Err s={s} />
      <Submit>보내기</Submit>
    </form>
  );
}
