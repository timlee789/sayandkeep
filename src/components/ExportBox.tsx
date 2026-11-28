"use client";

import { useActionState } from "react";

/** Admin: write the production package into the Work folder. */
export default function ExportBox(props: {
  action: (prev: string | null, f: FormData) => Promise<string | null>;
  defaultName: string;
  root: string;
}) {
  const [msg, formAction, pending] = useActionState(props.action, null);
  return (
    <form action={formAction} className="space-y-2">
      <label className="block">
        <span className="text-sm text-stone-500">작품 폴더 이름 (영어·숫자·_·-) — {props.root}/</span>
        <input name="name" defaultValue={props.defaultName} className="field font-mono" />
      </label>
      <button disabled={pending} className="rounded-xl bg-teal-700 px-4 py-2 font-bold text-white disabled:opacity-50">
        {pending ? "내보내는 중…" : "제작 꾸러미 내보내기"}
      </button>
      {msg && <p className="break-all text-sm">{msg}</p>}
      <p className="text-xs text-stone-500">같은 이름이 있으면 _v2, _v3 … 새 폴더로 만듭니다 (덮어쓰지 않음).</p>
    </form>
  );
}
