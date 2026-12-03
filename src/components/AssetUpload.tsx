"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { postWithFile } from "@/lib/sendUpload";

/** Stage 8: send a picture/clip (or an audio file) for one scene. */
export default function AssetUpload(props: {
  token: string;
  sceneId: string;
  kind: "visual" | "narration";
  label: string;
  accept: string;
  primary?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "sending" | "error">("idle");
  const [error, setError] = useState("");
  const router = useRouter();

  async function send(file: File) {
    setState("sending");
    const res = await postWithFile(props.token, "scene-asset", "file", file, { sceneId: props.sceneId, kind: props.kind }).catch(() => null);
    if (!res) {
      setError("올리지 못했어요.");
      return setState("error");
    }
    if (!res.ok) {
      setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "올리지 못했어요.");
      return setState("error");
    }
    setState("idle");
    router.refresh();
  }

  return (
    <div>
      <input
        ref={input}
        type="file"
        accept={props.accept}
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
        className={props.primary ? "btn-primary w-full" : "w-full rounded-2xl bg-white p-3 text-lg font-semibold ring-1 ring-stone-300 disabled:opacity-50"}
      >
        {state === "sending" ? "올리는 중…" : props.label}
      </button>
      {state === "error" && <p className="mt-1 text-lg text-red-700">{error} 다시 해 주세요.</p>}
    </div>
  );
}
