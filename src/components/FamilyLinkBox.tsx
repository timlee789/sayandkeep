"use client";

import { useActionState, useState } from "react";

type Result = { link?: string; error?: string } | null;

/** Stage 8: the customer makes a link for a family member who will film some scenes. */
export default function FamilyLinkBox({ action }: { action: (prev: Result, f: FormData) => Promise<Result> }) {
  const [result, formAction, pending] = useActionState(action, null);
  const [copied, setCopied] = useState(false);
  const full = result?.link && typeof window !== "undefined" ? `${window.location.origin}${result.link}` : result?.link;
  return (
    <div className="space-y-3">
      <form action={formAction} className="space-y-2">
        <input
          name="name"
          className="w-full rounded-2xl border border-stone-300 p-4 text-xl focus:border-teal-700 focus:outline-none"
          placeholder="누구에게 부탁하세요? (예: 딸)"
          aria-label="부탁할 가족"
        />
        <button disabled={pending} className="btn-secondary w-full">
          {pending ? "만드는 중…" : "부탁할 링크 만들기"}
        </button>
      </form>
      {result?.error && <p className="text-lg text-red-700">{result.error}</p>}
      {full && (
        <div className="space-y-2 rounded-2xl bg-teal-50 p-3 ring-1 ring-teal-100">
          <p className="text-lg">이 링크를 문자나 카카오톡으로 보내 주세요. 찍을 장면만 보이고, 이야기는 보이지 않아요. 30일 동안 쓸 수 있어요.</p>
          <p className="break-all rounded-xl bg-white p-2 font-mono text-base">{full}</p>
          <button
            type="button"
            className="btn-primary w-full"
            onClick={async () => {
              await navigator.clipboard.writeText(full);
              setCopied(true);
            }}
          >
            {copied ? "복사했어요" : "링크 복사하기"}
          </button>
        </div>
      )}
    </div>
  );
}
