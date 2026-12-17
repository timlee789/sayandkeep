"use client";

import { useActionState, useState } from "react";
import { makeInvite } from "@/app/admin/invites/actions";

export function InviteForm() {
  const [state, action, pending] = useActionState(makeInvite, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <label className="flex flex-col text-base">
        이름
        <input name="name" className="rounded border px-2 py-1" placeholder="예: 김영희 권사님" />
      </label>
      <label className="flex flex-col text-base">
        전화번호
        <input name="phone" required inputMode="tel" className="rounded border px-2 py-1" placeholder="404 555 0123" />
      </label>
      <button disabled={pending} className="rounded bg-teal-700 px-4 py-2 text-white disabled:opacity-50">
        {pending ? "만드는 중…" : "초대 링크 만들기"}
      </button>
      {state?.error && <p className="w-full text-red-700">{state.error}</p>}
      {state?.ok && <p className="w-full text-teal-700">만들었어요. 바로 아래 “만든 초대 링크”를 열고 [복사]를 눌러 문자로 보내 주세요.</p>}
    </form>
  );
}

export function CopyLink({ url }: { url: string }) {
  const [done, setDone] = useState(false);
  return (
    <span className="flex items-center gap-2">
      <code className="max-w-[16rem] truncate text-base">{url}</code>
      <button
        type="button"
        className="rounded border px-2 py-1"
        onClick={() => navigator.clipboard.writeText(url).then(() => setDone(true), () => setDone(false))}
      >
        {done ? "복사됨" : "복사"}
      </button>
    </span>
  );
}
