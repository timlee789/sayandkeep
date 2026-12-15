"use client";

import { useState } from "react";

/**
 * [가족에게 보내기]: the phone's share sheet (KakaoTalk, text message). The address is known when the page is drawn,
 * because iOS Safari only opens the sheet inside the tap itself. No share sheet: copy the address.
 */
export function KeepShare({ url, className = "k-btn k-primary" }: { url: string; className?: string }) {
  const [msg, setMsg] = useState("");
  const [failed, setFailed] = useState(false);
  const note = (t: string, bad = false) => {
    setMsg(t);
    setFailed(bad);
    setTimeout(() => setMsg(""), bad ? 15000 : 5000);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      return note("주소를 복사했어요");
    } catch {
      /* old phones: the old way below */
    }
    try {
      const t = document.createElement("textarea");
      t.value = url;
      t.setAttribute("readonly", "");
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.appendChild(t);
      t.select();
      t.setSelectionRange(0, url.length);
      const ok = document.execCommand("copy");
      t.remove();
      if (ok) note("주소를 복사했어요");
      else note("복사가 안 됐어요. 아래 주소를 길게 눌러 직접 복사해 주세요.", true);
    } catch {
      note("복사가 안 됐어요. 아래 주소를 길게 눌러 직접 복사해 주세요.", true);
    }
  };
  const share = () => {
    if (typeof navigator.share === "function") {
      // called straight from the tap (no await before it)
      navigator.share({ title: "제 이야기를 간직해 두었어요", url }).catch((e: unknown) => {
        if ((e as { name?: string })?.name !== "AbortError") void copy();
      });
      return;
    }
    void copy();
  };
  return (
    <>
      <button type="button" className={className} onClick={share}>
        가족에게 보내기
      </button>
      {msg && (
        <p className="k-mute" role="status" style={{ margin: "6px 0 0" }}>
          {msg}
        </p>
      )}
      {msg && failed && <p className="k-mute k-small" style={{ wordBreak: "break-all", userSelect: "all" }}>{url}</p>}
    </>
  );
}
