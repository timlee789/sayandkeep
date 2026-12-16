"use client";


import { useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";

/**
 * A3 (Tim 2026-12-13): the message to show for a failed server action. In production Next replaces a thrown
 * message with an English one ("An error occurred in the Server Components render…"), so only our own Korean
 * words are shown; anything else becomes the fallback.
 */
export function userMessage(e: unknown, fallback: string) {
  const m = e instanceof Error ? e.message : "";
  return m && /[가-힣]/.test(m) && !/Server Components|digest/i.test(m) ? m : fallback;
}

/** Bottom sheet (or a dialog in the middle with center). */
export function Sheet({ open, onClose, center, children }: { open: boolean; onClose: () => void; center?: boolean; children: ReactNode }) {
  if (!open) return null;
  // Drawn at the end of the page so a sticky header (with blur) cannot clip it.
  const big = typeof document !== "undefined" && document.documentElement.classList.contains("sk-big") ? " big" : "";
  return createPortal(
    <div className={`k${big}`} data-k style={{ display: "contents" }}>
      <div className={`k-shade${center ? " center" : ""}`} onClick={(e) => e.target === e.currentTarget && onClose()}>
        <div className="k-sheet" role="dialog" aria-modal="true">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** [도움]: call or text the person in charge, bigger letters. No read-aloud (DEC-010).
 *  more: extra content under the contact buttons (the first page puts how it works, the price and the questions here). */
export function HelpButton({ phone, email = "", later, more }: { phone: string; email?: string; later?: boolean; more?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [big, setBig] = useState(false);
  // The class on <html> is set before the first paint by the script in the root layout;
  // the sheet reads it each time it opens.
  const toggle = () => {
    const on = !big;
    setBig(on);
    try { localStorage.setItem("sk_big", on ? "1" : "0"); } catch { /* private mode: only this page */ }
    document.documentElement.classList.toggle("sk-big", on);
  };
  return (
    <>
      <button type="button" className="k-help" onClick={() => { setBig(document.documentElement.classList.contains("sk-big")); setOpen(true); }}>
        도움
      </button>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <h3>무엇을 도와드릴까요?</h3>
        {phone ? (
          <>
            <a className="k-btn k-white" href={`tel:${phone}`}>📞 담당자에게 전화하기</a>
            <a className="k-btn k-white" href={`sms:${phone}`}>💬 문자 보내기</a>
          </>
        ) : null}
        {/* Tim 2026-12-12: the pilot has an email only */}
        {email && (
          <a className="k-btn k-white" href={`mailto:${email}`}>
            ✉️ 이메일 보내기 <span className="k-mute k-small">{email}</span>
          </a>
        )}
        {!phone && !email && <p className="k-mute">담당자 연락처를 준비하고 있어요.</p>}
        {more}
        {later && (
          <a className="k-btn k-white" href="/later">
            ⏸ 그만하고 나중에 할게요
          </a>
        )}
        <button type="button" className="k-btn k-white" onClick={toggle}>
          🔠 글씨 {big ? "보통으로" : "크게"}
        </button>
        <button type="button" className="k-btn k-primary" onClick={() => setOpen(false)}>
          닫기
        </button>
      </Sheet>
    </>
  );
}

/** A submit button that shows it is working. */
export function Submit({ children, className = "k-btn k-primary", name, value, disabled }: { children: ReactNode; className?: string; name?: string; value?: string; disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button className={className} disabled={pending || disabled} name={name} value={value}>
      {pending ? "잠시만요…" : children}
    </button>
  );
}

/** A button that asks once ("…정할까요?") before running a server action. */
export function ConfirmButton({
  label,
  className = "k-btn k-primary",
  title,
  body,
  yes = "네",
  no = "아니요",
  action,
}: {
  label: ReactNode;
  className?: string;
  title: string;
  body?: ReactNode;
  yes?: string;
  no?: string;
  action: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} center>
        <h3>{title}</h3>
        {body && <p style={{ margin: 0 }}>{body}</p>}
        <form action={action} className="k-stack">
          <Submit>{yes}</Submit>
        </form>
        <button type="button" className="k-btn k-white" onClick={() => setOpen(false)}>
          {no}
        </button>
      </Sheet>
    </>
  );
}

/** A button that opens a sheet with any content (forms inside are server actions). */
export function SheetButton({
  label,
  className = "k-btn k-white",
  children,
  center,
  closeOnSubmit,
}: {
  label: ReactNode;
  className?: string;
  children: ReactNode;
  center?: boolean;
  closeOnSubmit?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} center={center}>
        {closeOnSubmit ? (
          <div className="k-stack" onSubmit={() => setTimeout(() => setOpen(false), 400)}>
            {children}
          </div>
        ) : (
          children
        )}
        <button type="button" className="k-btn k-white" onClick={() => setOpen(false)}>
          닫기
        </button>
      </Sheet>
    </>
  );
}

/** "‹ 이전" that goes to the browser's last page (or the first page when there is none). */
export function BackHistory() {
  const router = useRouter();
  const go = () => {
    if (window.history.length > 1) router.back();
    else router.push("/");
  };
  return (
    <button type="button" className="k-back" onClick={go}>
      ‹ 이전
    </button>
  );
}

/** Tim 2026-12-04: copy a YouTube title or description on the finished page. */
export function CopyButton({ text, label = "복사", className = "k-btn k-white k-copy" }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState<"" | "ok" | "no">("");
  const show = (d: "ok" | "no") => { setDone(d); setTimeout(() => setDone(""), d === "ok" ? 2000 : 6000); };
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            return show("ok");
          } catch { /* old phones: try the old way below */ }
          try {
            const t = document.createElement("textarea");
            t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
            document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
            const ok = document.execCommand("copy");
            t.remove();
            show(ok ? "ok" : "no");
          } catch { show("no"); }
        }}
      >
        {done === "ok" ? "✓ 복사했어요" : label}
      </button>
      {done === "no" && <p className="k-mute" role="status">복사가 안 됐어요. 글자를 길게 눌러 직접 복사해 주세요.</p>}
    </>
  );
}

const never = () => () => {};
/** Tim 2026-12-16: may SayAndKeep put this video on its own channel? Never ticked beforehand; the same tick takes it back. */
export function ChannelAsk({ on, action }: { on: boolean; action: (value: boolean) => Promise<void> }) {
  const [value, setValue] = useState(on);
  // not before the page is ready: a tick made earlier would show but not be saved
  const ready = useSyncExternalStore(never, () => true, () => false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="k-channel">
      <label className="k-checkrow">
        <input
          type="checkbox"
          checked={value}
          disabled={busy || !ready}
          onChange={async (e) => {
            const next = e.target.checked;
            setValue(next);
            setBusy(true);
            setErr(null);
            try {
              await action(next);
            } catch (x) {
              setValue(!next);
              setErr(userMessage(x, "잘 안 됐어요. 화면을 새로 열고 다시 해 주세요."));
            }
            setBusy(false);
          }}
        />
        <span>
          이 영상을 SayAndKeep YouTube 채널에 올려도 좋아요
          <small>누구나 볼 수 있게 돼요. 안 하셔도 괜찮아요.</small>
        </span>
      </label>
      <p className="k-mute" role="status">{err ?? (value && !busy ? "고맙습니다. 체크를 지우시면 채널에서 내려요." : "")}</p>
    </div>
  );
}

/** DEC-042 D1: paste the YouTube link back (server action; a wrong link shows its message here). */
export function YoutubeLinkForm({ action }: { action: (f: FormData) => Promise<void> }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="k-stack"
      action={async (f) => {
        setErr(null);
        try {
          await action(f);
        } catch (e) {
          setErr(userMessage(e, "잘 안 됐어요. 화면을 새로 열고 다시 해 주세요. 계속 안 되면 [도움]을 눌러 주세요."));
        }
      }}
    >
      <input className="k-input k-link-input" name="url" inputMode="url" autoComplete="off" placeholder="https://youtu.be/…" aria-label="YouTube 영상 주소" />
      {err && <p className="k-warn">{err}</p>}
      <Submit>이 주소로 할게요</Submit>
    </form>
  );
}
