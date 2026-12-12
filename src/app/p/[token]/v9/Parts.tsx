"use client";

import { Icon } from "@/components/v9/Icons";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/v9/Client";
import { Recorder } from "@/components/v9/Recorder";
import { useKeptText } from "@/components/v9/Keep";
import { aiBackground, fixAgain, fixAnswer, giveOpinion, unclearFix, unclearOk, unclearRemove } from "../v9actions";
import { postWithFile } from "@/lib/sendUpload";

/** 🎤 말로 하기 / ✍ 글로 쓰기 → the words (said words are written down first so the customer can see them). */
export function SayOrWrite({ token, k, onWords, busy }: { token: string; k: string; onWords: (w: string) => void; busy?: boolean }) {
  // what was said or typed stays on this phone until it is sent
  const [words, setWords] = useKeptText(k);
  const [writing, setWriting] = useState(false);
  const [lost, setLost] = useState(false);
  if (words !== null || writing) {
    return (
      <div className="k-stack">
        {words !== null && <p className="k-mute" style={{ margin: 0 }}>이렇게 받아 적었어요. 고치셔도 돼요.</p>}
        <textarea className="k-input" value={words ?? ""} onChange={(e) => setWords(e.target.value)} autoFocus />
        <button type="button" className="k-btn k-primary" disabled={busy || !(words ?? "").trim()} onClick={() => { const w = (words ?? "").trim(); setWords(null); onWords(w); }}>
          {busy ? "잠시만요…" : "보내기"}
        </button>
      </div>
    );
  }
  return (
    <div className="k-stack">
      {lost && <p className="k-warn">잘 못 받아 적었어요. 한 번 더 말씀하시거나 글로 써 주세요.</p>}
      <Recorder token={token} part="fix" maxSec={60} small label="말로 하기" onText={(t) => (t ? setWords(t) : setLost(true))} />
      <button type="button" className="k-btn k-white" onClick={() => { setWriting(true); setWords(""); }}><Icon name="pen" /> 글로 쓰기</button>
    </div>
  );
}

/** Tim 2026-12-06: a word that was not heard well is fixed by typing it — saying it again could be misheard again. */
export function WriteOnly({ k, onWords, busy, placeholder }: { k: string; onWords: (w: string) => void; busy?: boolean; placeholder?: string }) {
  const [words, setWords] = useKeptText(k);
  const w = (words ?? "").trim();
  return (
    <div className="k-stack">
      <textarea className="k-input" value={words ?? ""} placeholder={placeholder} onChange={(e) => setWords(e.target.value)} autoFocus />
      <button type="button" className="k-btn k-primary" disabled={busy || !w} onClick={() => { setWords(null); onWords(w); }}>
        {busy ? "잠시만요…" : "보내기"}
      </button>
    </div>
  );
}

// --- A2 잘 안 들린 곳 ---------------------------------------------------------

export function UnclearCard({
  token,
  index,
  total,
  spot,
  audio,
}: {
  token: string;
  index: number;
  total: number;
  spot: { id: string; heard: string; sentence: string; whole: boolean; startSec: number | null; endSec: number | null };
  audio: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const player = useRef<HTMLAudioElement | null>(null);
  const listen = () => {
    const a = player.current;
    if (!a) return;
    a.currentTime = spot.startSec ?? 0;
    a.play();
    if (spot.endSec != null) {
      const stopAt = spot.endSec;
      const watch = () => { if (a.currentTime >= stopAt) { a.pause(); a.removeEventListener("timeupdate", watch); } };
      a.addEventListener("timeupdate", watch);
    }
  };
  const [before, after] = spot.whole ? ["", ""] : [spot.sentence.slice(0, spot.sentence.indexOf(spot.heard)), spot.sentence.slice(spot.sentence.indexOf(spot.heard) + spot.heard.length)];
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 14 }}>
        <b>잘 안 들린 곳 {index + 1} / {total}</b>
        <button type="button" className="k-help" onClick={listen}>▶ 들어 보기</button>
      </div>
      <audio ref={player} src={audio} preload="auto" />
      <p className="k-label">원래 말씀</p>
      <div className="k-text">
        {spot.whole ? <mark>{spot.sentence}</mark> : <>“{before}<mark>{spot.heard}</mark>{after}”</>}
      </div>
      <p style={{ fontWeight: 700, marginTop: 14 }}>
        {spot.whole ? "이 부분이 잘 안 들렸어요." : <>‘{spot.heard}’(으)로 들렸어요. 맞나요?</>}
      </p>
      <div className="k-stack">
        <div className="k-row k-row-fit">
          <button type="button" className="k-btn k-white" disabled={pending} onClick={() => start(() => unclearRemove(token, spot.id))}>그 부분은 빼 주세요</button>
          <button type="button" className="k-btn k-white" disabled={pending} onClick={() => setOpen(true)}>고칠게요</button>
        </div>
        {!spot.whole && (
          <button type="button" className="k-btn k-primary" disabled={pending} onClick={() => start(() => unclearOk(token, spot.id))}>
            {pending ? "잠시만요…" : "맞아요"}
          </button>
        )}
      </div>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <h3>{spot.whole ? "그 부분을 글로 써 주세요" : `‘${spot.heard}’ 대신 맞는 말을 써 주세요`}</h3>
        <WriteOnly k={`unclear:${spot.id}`} busy={pending} placeholder={spot.whole ? "하신 말씀을 적어 주세요" : "맞는 말"} onWords={(w) => start(async () => { await unclearFix(token, spot.id, w); setOpen(false); })} />
        <button type="button" className="k-btn k-white" onClick={() => setOpen(false)}>닫기</button>
      </Sheet>
    </>
  );
}

// --- B2 + C: the whole text, opinions, tapping a sentence -------------------------

type S = { n: number; s: string; y?: boolean };

export function OpinionArea({ token, pid, title, paras }: { token: string; pid: string; title: string; paras: S[][] }) {
  const [sheet, setSheet] = useState<"opinion" | "sentence" | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const all = paras.flat();
  const send = (w: string) => start(async () => { await giveOpinion(token, w, sheet === "sentence" ? picked : null); setSheet(null); setPicked(null); });
  return (
    <>
      <div className="k-text">
        <p style={{ fontWeight: 800 }}>{title}</p>
        {paras.map((p, i) => (
          <p key={i}>
            {p.map((x) => (
              <span key={x.n}>
                <span className={`k-sent${x.y ? " yl" : ""}${picked === x.n ? " on" : ""}`} onClick={() => { setPicked(x.n); setSheet("sentence"); }}>
                  {x.s}
                </span>{" "}
              </span>
            ))}
          </p>
        ))}
      </div>
      <p className="k-mute k-small" style={{ margin: "6px 0 0" }}>고칠 문장을 눌러도 돼요.</p>
      <p style={{ fontWeight: 700, marginTop: 14 }}>읽어 보시고 어떠세요?</p>
      <button type="button" className="k-btn k-white" onClick={() => setSheet("opinion")}>고칠 곳이 있어요</button>
      <Sheet open={sheet !== null} onClose={() => { setSheet(null); setPicked(null); }}>
        {sheet === "sentence" && picked != null ? (
          <>
            <h3>이 문장을 어떻게 고칠까요?</h3>
            <div className="k-text">{all.find((x) => x.n === picked)?.s}</div>
          </>
        ) : (
          <>
            <h3>어디를 어떻게 고칠까요?</h3>
            <p className="k-mute k-small" style={{ margin: 0 }}>
              예: 박 사장님은 겨울이 아니라 봄에 왔어요 · 마지막을 더 짧게 · 아버지 이야기도 넣어 주세요 · 이 말은 빼 주세요
            </p>
          </>
        )}
        <SayOrWrite token={token} k={sheet === "sentence" ? `${pid}:sentence:${picked}` : `${pid}:opinion`} busy={pending} onWords={send} />
        <button type="button" className="k-btn k-white" onClick={() => { setSheet(null); setPicked(null); }}>닫기</button>
      </Sheet>
    </>
  );
}

// --- D 이렇게 고칠게요 ------------------------------------------------------------

type FixT = { id: string; kind: string; sentenceNo: number; before: string; after: string; said: string };

export function FixCard({
  token,
  index,
  total,
  fix,
  full,
}: {
  token: string;
  index: number;
  total: number;
  fix: FixT;
  full: { title: string; paras: { n: number; s: string }[][]; ok: { kind: string; sentenceNo: number; after: string }[] };
}) {
  const router = useRouter();
  const [sheet, setSheet] = useState<"full" | "again" | "pick" | null>(null);
  const [pending, start] = useTransition();
  const answer = (a: "ok" | "wrong") =>
    start(async () => {
      const r = await fixAnswer(token, fix.id, a);
      if (r === "pick") setSheet("pick");
      router.refresh();
    });
  const show = (n: number, s: string) => {
    const done = full.ok.find((f) => f.sentenceNo === n && f.kind !== "insert");
    const ins = [...full.ok, ...(fix.kind === "insert" ? [fix] : [])].filter((f) => f.kind === "insert" && f.sentenceNo === n);
    const isNow = fix.kind !== "insert" && fix.sentenceNo === n;
    const body = isNow ? (
      <span className="k-sent on">{fix.kind === "delete" ? <span className="k-strike">{s}</span> : <mark>{fix.after}</mark>}</span>
    ) : done ? (
      done.kind === "delete" ? <span className="k-strike">{s}</span> : <mark>{done.after}</mark>
    ) : (
      s
    );
    return (
      <span key={n}>
        {body}{" "}
        {ins.map((f, k) => (
          <span key={k} className={fix.kind === "insert" && fix.sentenceNo === n ? "k-sent on" : ""}>
            <mark>{f.after}</mark>{" "}
          </span>
        ))}
      </span>
    );
  };
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 14 }}>
        <b>고칠 곳 {index + 1} / {total}</b>
        <button type="button" className="k-help" onClick={() => setSheet("full")}>📄 전체 글 보기</button>
      </div>
      <div className="k-said">말씀: “{fix.said}”</div>
      {fix.kind === "insert" ? (
        <>
          <p className="k-label">여기에 넣을게요</p>
          <div className="k-text" style={{ background: "#fffbeb", borderColor: "#fcd34d" }}>{fix.after}</div>
        </>
      ) : (
        <>
          <p className="k-label">지금 문장</p>
          <div className="k-text">{fix.before}</div>
          <p className="k-label">{fix.kind === "delete" ? "이 문장을 뺄게요" : "이렇게 고칠게요"}</p>
          <div className="k-text" style={{ background: "#fffbeb", borderColor: "#fcd34d" }}>
            {fix.kind === "delete" ? <span className="k-strike">{fix.before}</span> : fix.after}
          </div>
        </>
      )}
      <div className="k-stack" style={{ marginTop: 16 }}>
        <div className="k-row">
          <button type="button" className="k-btn k-white" disabled={pending} onClick={() => answer("wrong")}>여기가 아니에요</button>
          <button type="button" className="k-btn k-white" disabled={pending} onClick={() => setSheet("again")}>다르게 고쳐 주세요</button>
        </div>
        <button type="button" className="k-btn k-primary" disabled={pending} onClick={() => answer("ok")}>
          {pending ? "잠시만요…" : "좋아요"}
        </button>
      </div>
      <Sheet open={sheet === "full"} onClose={() => setSheet(null)}>
        <h3>전체 글</h3>
        <p className="k-mute k-small" style={{ margin: 0 }}>지금 고치는 곳은 테두리, 고친 곳은 노란색이에요.</p>
        <div className="k-text" style={{ fontSize: "calc(var(--fs) * .9)" }}>
          <p style={{ fontWeight: 800 }}>{full.title}</p>
          {full.paras.map((p, i) => (
            <p key={i}>{p.map((x) => show(x.n, x.s))}</p>
          ))}
        </div>
        <button type="button" className="k-btn k-primary" onClick={() => setSheet(null)}>닫기</button>
      </Sheet>
      <Sheet open={sheet === "again"} onClose={() => setSheet(null)}>
        <h3>어떻게 고치면 좋을까요?</h3>
        <SayOrWrite token={token} k={`fix:${fix.id}`} busy={pending} onWords={(w) => start(async () => { await fixAgain(token, fix.id, w); setSheet(null); router.refresh(); })} />
        <button type="button" className="k-btn k-white" onClick={() => setSheet(null)}>닫기</button>
      </Sheet>
      <Sheet open={sheet === "pick"} onClose={() => setSheet(null)} center>
        <h3>어느 문장인지 알려 주세요</h3>
        <p style={{ margin: 0 }}>글에서 고칠 문장을 눌러 주세요.</p>
        <button type="button" className="k-btn k-primary" onClick={() => setSheet(null)}>알겠어요</button>
      </Sheet>
    </>
  );
}

// --- 📷 사진 ------------------------------------------------------------------

export function PhotoUpload({ token, look }: { token: string; look?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const send = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    const res = await postWithFile(token, "show", "file", file, look ? { note: "그림 속 주인공 사진", look: "1" } : { note: "" }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const b = res ? await res.json().catch(() => null) : null;
      setMsg(b?.error ?? "보내지 못했어요. 한 번 더 해 주세요.");
      return;
    }
    setMsg("잘 받았어요.");
    router.refresh();
  };
  return (
    <div className="k-stack">
      <label className="k-btn k-primary">
        {busy ? "보내는 중…" : "📷 지금 찍기"}
        <input type="file" accept={look ? "image/*" : "image/*,video/*"} capture={look ? "user" : "environment"} hidden onChange={(e) => send(e.target.files?.[0])} />
      </label>
      <label className="k-btn k-white">
        🖼 휴대폰에 있는 사진 고르기
        <input type="file" accept={look ? "image/*" : "image/*,video/*"} hidden onChange={(e) => send(e.target.files?.[0])} />
      </label>
      {msg && <p className="k-note">{msg}</p>}
    </div>
  );
}

/**
 * Screen C "사진 넣기" (C4): one or more photos at once, with an optional line about them. Placement
 * (Claude picks the sentence) is asked only with the last file, so two files never race for the same sentence.
 */
export function PhotoAdd({ token }: { token: string }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const send = async (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    setMsg(null);
    let sent = 0;
    for (const [k, f] of files.entries()) {
      setBusy(files.length > 1 ? `사진을 넣는 중… (${k + 1}/${files.length})` : "사진을 넣는 중…");
      const fields: Record<string, string> = { place: k === files.length - 1 ? "1" : "0" };
      if (note.trim()) fields.note = note.trim();
      const res = await postWithFile(token, "show", "file", f, fields).catch(() => null);
      if (!res?.ok) {
        const b = res ? await res.json().catch(() => null) : null;
        setMsg(b?.error ?? "사진을 넣지 못했어요. 한 번 더 해 주세요.");
        break;
      }
      sent++;
    }
    setBusy(null);
    if (sent) {
      setNote("");
      router.refresh();
    }
  };
  return (
    <div className="k-stack">
      <input className="k-input" value={note} maxLength={80} placeholder="사진 설명 (안 써도 돼요)" onChange={(e) => setNote(e.target.value)} disabled={Boolean(busy)} />
      <label className={`k-btn k-primary${busy ? " k-busy" : ""}`}>
        {busy ?? "📷 사진 넣기"}
        <input type="file" accept="image/*" multiple hidden disabled={Boolean(busy)} onChange={(e) => { send(e.target.files); e.target.value = ""; }} />
      </label>
      {msg && <p className="k-warn">{msg}</p>}
    </div>
  );
}

/**
 * ② one scene's background: [📷 내 사진으로 바꾸기] (or [다른 사진으로]) and, under the customer's photo,
 * [AI 그림으로 되돌리기] (Tim 2026-12-05).
 */
export function BackgroundPhoto({ token, sceneId, mine, canUndo, short = false }: { token: string; sceneId: string; mine: boolean; canUndo: boolean; short?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"send" | "undo" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const send = async (file: File | undefined) => {
    if (!file) return;
    setBusy("send");
    setMsg(null);
    const res = await postWithFile(token, "background", "file", file, { sceneId }).catch(() => null);
    setBusy(null);
    if (!res?.ok) {
      const b = res ? await res.json().catch(() => null) : null;
      setMsg(b?.error ?? "보내지 못했어요. 한 번 더 해 주세요.");
      return;
    }
    router.refresh();
  };
  const undo = async () => {
    setBusy("undo");
    setMsg(null);
    try {
      await aiBackground(token, sceneId);
      router.refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "되돌리지 못했어요.");
    }
    setBusy(null);
  };
  return (
    <div className="k-pic-bg">
      <label className={`k-btn k-white k-small${busy ? " k-busy" : ""}`}>
        {/* Tim 2026-12-07: a photo costs nothing (no AI, no PC) — the button says so, like "고치기 · $0.50" */}
        {busy === "send" ? "사진을 넣는 중…" : mine ? `📷 다른 사진으로${short ? " · 무료" : ""}` : short ? "사진으로 교체 · 무료" : "📷 내 사진으로 바꾸기"}
        <input type="file" accept="image/*" hidden disabled={Boolean(busy)} onChange={(e) => send(e.target.files?.[0])} />
      </label>
      {mine && canUndo && (
        <button type="button" className="k-btn k-white k-small" disabled={Boolean(busy)} onClick={undo}>
          {busy === "undo" ? "되돌리는 중…" : short ? "그림으로" : "AI 그림으로 되돌리기"}
        </button>
      )}
      {msg && <p className="k-note" style={{ margin: 0 }}>{msg}</p>}
    </div>
  );
}

/** A button that opens "🎤 말로 하기 / ✍ 글로 쓰기" and sends the words to a server action. */
export function WordsSheet({
  token,
  pid,
  label,
  title,
  hint,
  className = "k-btn k-white",
  act,
}: {
  token: string;
  pid: string;
  label: string;
  title: string;
  hint?: string;
  className?: string;
  act: (words: string) => Promise<void | { refused?: string }>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [refused, setRefused] = useState<string | null>(null);
  // Tim 2026-12-11: a page opened before a new version of the site went up cannot reach the server any more
  // (the request comes back "not found"). The words are kept on this phone and the customer opens the page again.
  const [stale, setStale] = useState(false);
  const k = `${pid}:words:${title}`;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{label}</button>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <h3>{title}</h3>
        {hint && <p className="k-mute k-small" style={{ margin: 0 }}>{hint}</p>}
        <SayOrWrite
          token={token}
          k={k}
          busy={pending}
          onWords={(w) =>
            start(async () => {
              setRefused(null);
              setStale(false);
              let r: void | { refused?: string };
              try {
                r = await act(w);
              } catch {
                localStorage.setItem(`sk_text:${k}`, w);
                setStale(true);
                return;
              }
              // Tim 2026-12-06: a request for an illegal or immoral picture is refused, and at 6 영상 확인 one that is not
              // a picture (e-mail Tim) or names no scene: the sheet stays open with the reason
              if (r && r.refused) return setRefused(r.refused);
              setOpen(false);
              router.refresh();
            })
          }
        />
        {refused && <p className="k-warn">{refused}</p>}
        {stale && (
          <>
            <p className="k-warn">보내지 못했어요. 화면을 새로 열고 [보내기]를 한 번 더 눌러 주세요. 하신 말씀은 그대로 남아 있어요.</p>
            <button type="button" className="k-btn k-primary" onClick={() => location.reload()}>화면 새로 열기</button>
          </>
        )}
        <button type="button" className="k-btn k-white" onClick={() => setOpen(false)}>닫기</button>
      </Sheet>
    </>
  );
}

/** A7: the button works only after the box is checked (the server checks it again). */
export function CheckThenGo({ action, box, label }: { action: (f: FormData) => Promise<void>; box?: string; label: string }) {
  // Tim 2026-12-06: without `box` (애니메이션 영상) there is nothing to tick — just the button
  const [on, setOn] = useState(false);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="k-stack"
      action={(f) =>
        start(async () => {
          setErr(null);
          try {
            await action(f);
          } catch (e) {
            setErr(e instanceof Error ? e.message : "다시 한 번 눌러 주세요.");
          }
        })
      }
    >
      {box && (
        <label className="k-checkrow">
          <input type="checkbox" name="likeness" checked={on} onChange={(e) => setOn(e.target.checked)} />
          <span>{box}</span>
        </label>
      )}
      {err && <p className="k-warn">{err}</p>}
      <button className="k-btn k-primary" disabled={(box ? !on : false) || pending}>
        {pending ? "잠시만요…" : label}
      </button>
    </form>
  );
}
