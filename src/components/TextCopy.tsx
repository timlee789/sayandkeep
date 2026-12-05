"use client";

import { useState } from "react";
import { textToCopy } from "@/app/admin/actions";

/** Copies the text's words with a fresh link to the story; shows them too, for phones without clipboard. */
export function CopyText({ id }: { id: string }) {
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div className="w-full">
      <button
        type="button"
        className="rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white"
        onClick={async () => {
          const t = text ?? (await textToCopy(id));
          setText(t);
          try {
            await navigator.clipboard.writeText(t);
            setCopied(true);
          } catch {
            setCopied(false);
          }
        }}
      >
        {copied ? "✓ 복사했어요" : "문자 글 복사"}
      </button>
      {text && <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-stone-50 p-2 text-sm">{text}</pre>}
    </div>
  );
}
