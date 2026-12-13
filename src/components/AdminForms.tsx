"use client";

import { useActionState, useState, useTransition } from "react";
import type { CreateResult } from "@/app/admin/actions";

function fullLink(path: string) {
  return typeof window === "undefined" ? path : `${window.location.origin}${path}`;
}

function LinkBox({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  const url = fullLink(path);
  return (
    <div className="mt-3 rounded-xl bg-teal-50 p-3 ring-1 ring-teal-200">
      <p className="font-semibold text-teal-900">
        고객 링크 — 지금만 보입니다. 복사해서 문자나 카카오톡으로 보내세요.
      </p>
      <p className="mt-1 break-all font-mono text-sm">{url}</p>
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          setCopied(true);
        }}
        className="mt-2 rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white"
      >
        {copied ? "복사했습니다" : "링크 복사"}
      </button>
      <a
        href={path}
        target="_blank"
        rel="noopener"
        className="ml-2 inline-block rounded-lg bg-white px-3 py-1.5 font-semibold text-teal-900 ring-1 ring-teal-300"
      >
        고객 화면 열기
      </a>
    </div>
  );
}

export function LoginForm({
  action,
  next,
  autoFocus = true,
}: {
  action: (p: string | null, f: FormData) => Promise<string | null>;
  next?: string;
  autoFocus?: boolean;
}) {
  const [error, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="space-y-3">
      {next && <input type="hidden" name="next" value={next} />}
      <input
        type="password"
        name="password"
        required
        autoFocus={autoFocus}
        aria-label="비밀번호"
        placeholder="관리자 비밀번호"
        className="field"
      />
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button disabled={pending} className="w-full rounded-xl bg-teal-700 py-3 font-bold text-white disabled:opacity-50">
        들어가기
      </button>
    </form>
  );
}

export function CreateProjectForm(props: {
  action: (p: CreateResult, f: FormData) => Promise<CreateResult>;
  templates: { id: string; name: string; version: number }[];
}) {
  const [result, formAction, pending] = useActionState(props.action, null);
  return (
    <form action={formAction} className="space-y-3 text-base">
      <label className="block">
        <span className="font-semibold">고객 이름 또는 호칭</span>
        <input name="name" required className="field mt-1" placeholder="예: 김영희 권사님" />
      </label>
      <label className="block">
        <span className="font-semibold">이야기 안내 틀</span>
        <select name="templateId" required className="field mt-1">
          {props.templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} (v{t.version})
            </option>
          ))}
        </select>
      </label>
      <button disabled={pending} className="rounded-xl bg-teal-700 px-4 py-2.5 font-bold text-white disabled:opacity-50">
        {pending ? "만드는 중…" : "새 이야기 만들기"}
      </button>
      {result?.error && <p role="alert" className="text-red-700">{result.error}</p>}
      {result?.link && (
        <>
          <p className="font-semibold">{result.code}를 만들었습니다.</p>
          <LinkBox path={result.link} />
        </>
      )}
    </form>
  );
}

export function ReissueLinkButton({ action }: { action: () => Promise<string> }) {
  const [path, setPath] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (!window.confirm("새 링크를 만들면 예전 링크는 더 이상 열리지 않습니다. 계속할까요?")) return;
          start(async () => setPath(await action()));
        }}
        className="rounded-lg bg-stone-100 px-3 py-1.5 font-semibold ring-1 ring-stone-300 disabled:opacity-50"
      >
        새 링크 만들기
      </button>
      {path && <LinkBox path={path} />}
    </div>
  );
}

export function OpenAsCustomerButton({ action }: { action: () => Promise<string> }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        // Open the tab first (inside the click) so the browser does not block it.
        const tab = window.open("about:blank", "_blank");
        start(async () => {
          const path = await action();
          if (tab) tab.location.href = path;
          else window.location.href = path;
        });
      }}
      className="rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
    >
      {pending ? "여는 중…" : "고객 화면 열어 보기"}
    </button>
  );
}

/** Tim 2026-12-12: [모두 좋아요 → 고객에게 보내기] on the scene pictures (says why when it cannot yet). */
export function SendPicturesButton({ action, disabled }: { action: () => Promise<string | null>; disabled?: boolean }) {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={pending || disabled}
        onClick={() => {
          if (!window.confirm("고객에게 \"장면 그림이 나왔어요\" 문자를 보낼 차례가 됩니다. 보낼까요?")) return;
          start(async () => setErr(await action()));
        }}
        className="rounded-xl bg-teal-700 px-5 py-3 text-lg font-bold text-white disabled:opacity-50"
      >
        {pending ? "보내는 중…" : "✓ 모두 좋아요 → 고객에게 보내기"}
      </button>
      {err && <p className="font-semibold text-red-700">{err}</p>}
    </div>
  );
}
