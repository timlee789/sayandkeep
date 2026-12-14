"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { userMessage } from "./Client";

/**
 * Tim 2026-12-12: [Google 포토에서 가져오기] on the ③ upload screen (see lib/googlePhotos.ts).
 * Sign in with Google → back here with ?gp=1 → [Google 포토 열기] (the Google Photos app on a phone) → pick → ✓/완료 →
 * back on this page it sees the pick, then copies the files one by one with a big progress screen, like the upload.
 * mode "test": the button shows only on a phone that opened the page once with ?gphotos=on (until Google verifies the app).
 */
type Row = { id: string; name: string; state: "wait" | "copy" | "done" | "fail"; msg?: string };
const TEST_KEY = "sk_gphotos";

export function GooglePhotos({ token, mode, disabled }: { token: string; mode: "off" | "test" | "all"; disabled: boolean }) {
  const router = useRouter();
  const api = `/api/p/${encodeURIComponent(token)}/google`;
  const clipApi = `/api/p/${encodeURIComponent(token)}/clip`;
  const [show, setShow] = useState(mode === "all");
  const [phase, setPhase] = useState<"idle" | "wait" | "copy" | "end">("idle");
  const [uri, setUri] = useState("");
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const busy = useRef(false);
  const post = useCallback(
    (body: object) => fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    [api],
  );

  const cleanUrl = () => {
    const u = new URL(window.location.href);
    u.searchParams.delete("gp");
    window.history.replaceState(null, "", u.pathname + (u.search ? u.search : "") + u.hash);
  };

  const copyAll = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setPhase("copy");
    setNote("");
    try {
      const r = await post({ action: "import" });
      const j = (await r.json().catch(() => ({}))) as { clips?: { id: string; name: string }[]; skipped?: number; error?: string };
      if (!r.ok) throw new Error(j.error || "Google 포토에서 고른 것을 읽지 못했어요.");
      const list: Row[] = (j.clips ?? []).map((c) => ({ id: c.id, name: c.name, state: "wait" }));
      setRows(list);
      const set = (id: string, patch: Partial<Row>) => setRows((rs) => rs.map((x) => (x.id === id ? { ...x, ...patch } : x)));
      let failed = 0;
      for (const row of list) {
        set(row.id, { state: "copy" });
        let ok = false;
        let msg = "";
        // a video Google is still getting ready: wait and try again (about 2 minutes)
        for (let tries = 0; tries < 7 && !ok; tries++) {
          const x = await post({ action: "copy", id: row.id }).catch(() => null);
          const y = x ? ((await x.json().catch(() => ({}))) as { ok?: boolean; error?: string }) : {};
          if (x?.ok && y.ok) ok = true;
          else {
            msg = y.error || "이 파일은 가져오지 못했어요.";
            if (x?.status !== 409) break;
            await new Promise((res) => setTimeout(res, 20000));
          }
        }
        if (!ok) {
          failed++;
          // nothing half-made stays in the list
          await fetch(clipApi, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "remove", id: row.id }) }).catch(() => {});
        }
        set(row.id, ok ? { state: "done" } : { state: "fail", msg });
      }
      await post({ action: "end" }).catch(() => {});
      cleanUrl();
      setPhase("end");
      const skipped = j.skipped ?? 0;
      setNote(
        [
          `Google 포토에서 ${list.length - failed}개를 가져왔어요.`,
          failed ? `${failed}개는 가져오지 못했어요.` : "",
          skipped ? `영상·사진이 아니거나 개수를 넘은 ${skipped}개는 빼었어요.` : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
      router.refresh();
    } catch (e) {
      setPhase("idle");
      setNote(userMessage(e, "잠시 뒤에 다시 해 주세요.")); // A3 (Tim 2026-12-13)
      cleanUrl();
    } finally {
      busy.current = false;
    }
  }, [post, clipApi, router]);

  // back from Google sign-in (?gp=1) or a reload while waiting: look at the pick until it is made
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const q = new URLSearchParams(window.location.search);
    if (q.get("gphotos") === "on") localStorage.setItem(TEST_KEY, "on");
    if (q.get("gphotos") === "off") localStorage.removeItem(TEST_KEY);
    const gp = q.get("gp");
    // read once after the first paint (the page is drawn on the server without this phone's setting)
    const first = setTimeout(() => {
      if (stop) return;
      if (gp === "1" || (mode === "test" && localStorage.getItem(TEST_KEY) === "on")) setShow(true);
      if (gp === "no" || gp === "fail") {
        setNote(gp === "no" ? "Google 로그인이 끝나지 않았어요. 다시 눌러 주세요." : "Google 포토에 연결하지 못했어요. 잠시 뒤에 다시 해 주세요.");
        cleanUrl();
      }
      if (gp === "1") void look();
    }, 0);
    if (gp !== "1")
      return () => {
        stop = true;
        clearTimeout(first);
      };
    const look = async () => {
      if (stop || busy.current) return;
      const r = await fetch(api).catch(() => null);
      const j = r?.ok ? ((await r.json()) as { on?: boolean; pickerUri?: string; set?: boolean; pollMs?: number }) : null;
      if (stop) return;
      if (!j?.on) {
        setPhase("idle");
        setNote("Google 로그인이 끝났어요. [Google 포토에서 가져오기]를 다시 눌러 주세요.");
        cleanUrl();
        return;
      }
      setUri(j.pickerUri ?? "");
      if (j.set) return void copyAll();
      setPhase("wait");
      timer = setTimeout(look, j.pollMs ?? 5000);
    };
    const onShow = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(timer);
        void look();
      }
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      stop = true;
      clearTimeout(first);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [api, mode, copyAll]);

  if (mode === "off" || !show) return null;

  if (phase === "copy") {
    const done = rows.filter((r) => r.state === "done" || r.state === "fail").length;
    const pct = rows.length ? Math.floor((done / rows.length) * 100) : 0;
    return (
      <div className="k-upnow k-gpnow" role="status" aria-live="polite">
        <h2>Google 포토에서 가져오고 있어요</h2>
        <p className="k-upnow-pct">{rows.length ? `${done} / ${rows.length}` : "…"}</p>
        <span className="k-upnow-bar" aria-hidden>
          <i style={{ width: `${pct}%` }} />
        </span>
        <p className="k-mute k-small">긴 영상은 하나에 1~2분 걸릴 수 있어요. 다 가져오면 아래 목록에 나와요. 그동안 이 화면을 켜 두세요.</p>
        {rows.some((r) => r.state === "fail") && (
          <ul className="k-small" style={{ textAlign: "left" }}>
            {rows
              .filter((r) => r.state === "fail")
              .map((r) => (
                <li key={r.id}>
                  {r.name}: {r.msg}
                </li>
              ))}
          </ul>
        )}
      </div>
    );
  }

  if (phase === "wait")
    return (
      <div className="k-note" style={{ marginTop: 12 }}>
        <b>Google 포토에서 골라 주세요</b>
        <p className="k-small" style={{ margin: "6px 0 10px" }}>
          아래 단추를 누르면 Google 포토가 열려요. 영상과 사진을 고르고 [완료]를 누른 뒤 이 화면으로 돌아오시면 바로 가져오기 시작해요.
        </p>
        {uri && (
          <a className="k-btn k-primary" href={`${uri}/autoclose`} target="_blank" rel="noopener noreferrer">
            Google 포토 열기
          </a>
        )}
        <button
          type="button"
          className="k-link"
          style={{ marginTop: 8 }}
          onClick={() => {
            void post({ action: "end" });
            cleanUrl();
            setPhase("idle");
          }}
        >
          그만두기
        </button>
      </div>
    );

  return (
    <>
      <a className="k-btn" href={`/api/google-photos/start?t=${encodeURIComponent(token)}`} aria-disabled={disabled} style={{ marginTop: 10, pointerEvents: disabled ? "none" : undefined }}>
        Google 포토에서 가져오기
      </a>
      {note && (
        <p className={phase === "end" ? "k-mute k-small" : "k-warn"} style={{ marginTop: 8 }}>
          {note}
        </p>
      )}
    </>
  );
}
