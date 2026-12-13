"use client";

import { useActionState } from "react";
import { askCode, checkCode, type FormState } from "@/app/start/actions";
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
