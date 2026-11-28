"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

/** Stage 7: "맞는 사진이 있어요" — upload a photo or video for one scene. */
export default function SceneUpload({ token, sceneId }: { token: string; sceneId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "sending" | "error">("idle");
  const router = useRouter();

  async function send(file: File) {
    setState("sending");
    const form = new FormData();
    form.set("file", file);
    form.set("sceneId", sceneId);
    const res = await fetch(`/api/p/${token}/show`, { method: "POST", body: form });
    if (!res.ok) return setState("error");
    setState("idle");
    router.refresh();
  }

  return (
    <div>
      <input
        ref={input}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) send(f);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        disabled={state === "sending"}
        onClick={() => input.current?.click()}
        className="w-full rounded-2xl bg-white p-3 text-lg font-semibold ring-1 ring-stone-300 disabled:opacity-50"
      >
        {state === "sending" ? "올리는 중…" : "📷 맞는 사진이 있어요 (올리기)"}
      </button>
      {state === "error" && <p className="mt-1 text-lg text-red-700">올리지 못했어요. 다시 해 주세요.</p>}
    </div>
  );
}
