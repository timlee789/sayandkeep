"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ClipPick, type Part, type PickItem } from "./ClipPick";
import { GooglePhotos } from "./GooglePhotos";

/**
 * DEC-050 ③ 영상 편집 · 2절 올리기 (휴대폰): pick many videos and photos at once, a bar per file, and when the
 * connection breaks [이어서 올리기] (pick the same file again — the parts already sent are kept).
 * Production: the file goes straight to Vercel Blob in parts (multipart; the state is kept in this browser).
 * Development: 8 MB parts to /api/p/<token>/clip (PUT).
 * DEC-053: the 고르기 screen (ClipPick); a file left out there is taken out again, the parts picked
 * ([여기부터]…[여기까지]) are saved with the file.
 * Tim 2026-12-12 (1번): after the iPhone's ✓ the customer first sees one big upload screen; when every file is up,
 * the 고르기 screen opens by itself. A file that stopped keeps the list (with the reason) instead.
 */
type Row = { key: string; name: string; size: number; sent: number; state: "wait" | "send" | "done" | "stop" | "error" | "out"; msg?: string };
type Start = { id: string; key: string; mode: "blob" | "disk" | "r2"; token?: string; have?: number[]; partBytes: number; mime: string; error?: string };
type BlobState = { uploadId: string; blobKey: string; parts: { etag: string; partNumber: number }[] };

const PARALLEL = 3;
const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);

function videoSeconds(file: File): Promise<number | null> {
  if (!file.type.startsWith("video/") && !/\.(mov|mp4|m4v)$/i.test(file.name)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = (x: number | null) => {
      URL.revokeObjectURL(url);
      resolve(x);
    };
    const t = setTimeout(() => done(null), 6000);
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      clearTimeout(t);
      done(Number.isFinite(v.duration) ? v.duration : null);
    };
    v.onerror = () => {
      clearTimeout(t);
      done(null);
    };
    v.src = url;
  });
}

async function retry<T>(fn: () => Promise<T>, times = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < times; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
  throw last;
}

export function ClipUpload({
  token,
  unfinished,
  finish,
  keepDays,
  google = "off",
}: {
  token: string;
  /** Tim 2026-12-12: [Google 포토에서 가져오기] — "off" · "test" (phones that turned it on) · "all" */
  google?: "off" | "test" | "all";
  unfinished: { name: string; size: number }[];
  /** uploadsDone (consent "on") — Tim 2026-12-10: the 고르기 summary finishes in one tap */
  finish: (formData: FormData) => Promise<void>;
  keepDays: number;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const api = `/api/p/${encodeURIComponent(token)}/clip`;
  // DEC-053 고르기
  const [items, setItems] = useState<PickItem[]>([]);
  const [at, setAt] = useState(0);
  const [picking, setPicking] = useState(false);
  // Tim 2026-12-12: open 고르기 once the files just picked are all up
  const pickWhenUp = useRef(false);
  const files = useRef(new Map<string, File>());
  const ids = useRef(new Map<string, string>()); // row → Clip.id
  const itemsRef = useRef<PickItem[]>([]);
  const running = useRef(false);
  const rowsRef = useRef<Row[]>([]);
  // [이대로 편집 맡기기] pressed: go on to the questions as soon as the uploads (and the saved parts) are done
  const want = useRef(false);
  const [finishing, setFinishing] = useState("");
  const saving = useRef(new Set<Promise<unknown>>());
  // Tim 2026-12-12: where a file stopped (start · parts · finish), sent to the server with the reason
  const stepOf = useRef(new Map<string, string>());
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  const post = (body: object) => fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const savePick = (key: string) => {
    const id = ids.current.get(key);
    const it = itemsRef.current.find((x) => x.key === key);
    if (!id || !it) return;
    const p = retry(() => post({ action: "pick", id, pieces: it.parts.map((x) => ({ in: x.in, out: x.out })) }).then((r) => (r.ok ? r : Promise.reject(new Error("pick")))), 3).catch(() => {});
    saving.current.add(p);
    void p.finally(() => saving.current.delete(p));
  };
  const dropped = (key: string) => !!itemsRef.current.find((x) => x.key === key)?.dropped;

  useEffect(() => {
    // leaving the page in the middle: the browser asks first
    const warn = (e: BeforeUnloadEvent) => {
      if (busy) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const set = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function sendOne(file: File, rowKey: string) {
    stepOf.current.set(rowKey, "start");
    const durationSec = await videoSeconds(file);
    const start = (await fetch(api, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "start",
        name: file.name,
        type: file.type,
        size: file.size,
        durationSec,
        lastModified: file.lastModified,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    }).then((r) => r.json())) as Start;
    if (start.error || !start.id) throw new Error(start.error || "올릴 수 없어요.");
    ids.current.set(rowKey, start.id);
    if (itemsRef.current.find((x) => x.key === rowKey)?.parts.length) savePick(rowKey);
    const total = Math.ceil(file.size / start.partBytes);
    stepOf.current.set(rowKey, `parts-${start.mode}`);
    const part = (n: number) => file.slice((n - 1) * start.partBytes, Math.min(file.size, n * start.partBytes));
    let sentBytes = 0;
    const progress = (add: number) => {
      sentBytes += add;
      set(rowKey, { sent: Math.min(file.size, sentBytes) });
    };

    if (start.mode === "disk") {
      const have = new Set(start.have ?? []);
      for (const n of have) progress(part(n).size);
      const todo = Array.from({ length: total }, (_, i) => i + 1).filter((n) => !have.has(n));
      let next = 0;
      await Promise.all(
        Array.from({ length: PARALLEL }, async () => {
          while (next < todo.length) {
            const n = todo[next++];
            const body = part(n);
            await retry(async () => {
              const r = await fetch(`${api}?id=${start.id}&part=${n}`, { method: "PUT", body });
              if (!r.ok) throw new Error("part");
            });
            progress(body.size);
          }
        }),
      );
    } else if (start.mode === "r2") {
      // DEC-050: straight to R2 with links signed by our server (it finishes the upload itself)
      const have = new Set(start.have ?? []);
      for (const n of have) progress(part(n).size);
      const todo = Array.from({ length: total }, (_, i) => i + 1).filter((n) => !have.has(n));
      const urls = new Map<number, string>();
      const sign = async (from: number) => {
        const want = todo.slice(from, from + 30).filter((n) => !urls.has(n));
        if (!want.length) return;
        const r = (await retry(() =>
          fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "sign", id: start.id, parts: want }) }).then((x) => {
            if (!x.ok) throw new Error("sign");
            return x.json();
          }),
        )) as { urls: { n: number; url: string }[] };
        for (const u of r.urls) urls.set(u.n, u.url);
      };
      let next = 0;
      await Promise.all(
        Array.from({ length: PARALLEL }, async () => {
          while (next < todo.length) {
            const k = next++;
            const n = todo[k];
            if (!urls.has(n)) await sign(k);
            const body = part(n);
            await retry(async () => {
              const r = await fetch(urls.get(n)!, { method: "PUT", body });
              if (!r.ok) throw new Error("part");
            });
            progress(body.size);
          }
        }),
      );
    } else {
      const { createMultipartUpload, uploadPart, completeMultipartUpload } = await import("@vercel/blob/client");
      const opts = { access: "private" as const, token: start.token!, contentType: start.mime };
      const saved = `sak-clip-${start.id}`;
      let st: BlobState | null = null;
      try {
        st = JSON.parse(localStorage.getItem(saved) ?? "null");
      } catch {}
      if (!st) {
        const m = await retry(() => createMultipartUpload(start.key, opts));
        st = { uploadId: m.uploadId, blobKey: m.key, parts: [] };
        localStorage.setItem(saved, JSON.stringify(st));
      }
      const state = st;
      const have = new Set(state.parts.map((x) => x.partNumber));
      for (const n of have) progress(part(n).size);
      const todo = Array.from({ length: total }, (_, i) => i + 1).filter((n) => !have.has(n));
      let next = 0;
      await Promise.all(
        Array.from({ length: PARALLEL }, async () => {
          while (next < todo.length) {
            const n = todo[next++];
            const body = part(n);
            const done = await retry(() => uploadPart(start.key, body, { ...opts, uploadId: state.uploadId, key: state.blobKey, partNumber: n }));
            state.parts.push({ etag: done.etag, partNumber: n });
            localStorage.setItem(saved, JSON.stringify(state));
            progress(body.size);
          }
        }),
      );
      await retry(() =>
        completeMultipartUpload(start.key, [...state.parts].sort((a, b) => a.partNumber - b.partNumber), { ...opts, uploadId: state.uploadId, key: state.blobKey }),
      );
      localStorage.removeItem(saved);
    }
    stepOf.current.set(rowKey, "finish");
    const done = (await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "done", id: start.id }) }).then((r) => r.json())) as {
      ok?: boolean;
      error?: string;
    };
    if (!done.ok) throw new Error(done.error || "다 올라가지 않았어요.");
  }

  /** One file at a time, in order; a file left out on the 고르기 screen is skipped (or taken out once it is up). */
  async function pump() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      for (;;) {
        const row = rowsRef.current.find((r) => r.state === "wait" && !dropped(r.key) && files.current.has(r.key));
        if (!row) break;
        const file = files.current.get(row.key)!;
        set(row.key, { state: "send" });
        rowsRef.current = rowsRef.current.map((r) => (r.key === row.key ? { ...r, state: "send" } : r));
        try {
          await sendOne(file, row.key);
          set(row.key, { state: "done", sent: file.size });
          rowsRef.current = rowsRef.current.map((r) => (r.key === row.key ? { ...r, state: "done" } : r));
          if (dropped(row.key)) await takeOut(row.key); // left out while it was going up
        } catch (e) {
          const msg = e instanceof Error ? e.message : "";
          // the reason goes to the server log (nothing shown to the customer changes)
          void post({ action: "fail", id: ids.current.get(row.key), step: stepOf.current.get(row.key), name: file.name, size: file.size, msg: msg || String(e) }).catch(() => {});
          const stopped = !msg || /fetch|network|part|Failed/i.test(msg);
          set(row.key, { state: stopped ? "stop" : "error", msg: stopped ? "연결이 끊겼어요. 같은 파일을 다시 고르시면 이어서 올려요." : msg });
          rowsRef.current = rowsRef.current.map((r) => (r.key === row.key ? { ...r, state: "error" } : r));
        }
      }
    } finally {
      running.current = false;
      setBusy(false);
      if (input.current) input.current.value = "";
      if (want.current) void tryFinish();
      else {
        router.refresh();
        if (pickWhenUp.current) {
          pickWhenUp.current = false;
          const stopped = rowsRef.current.some((r) => (r.state === "stop" || r.state === "error") && !dropped(r.key));
          if (!stopped) setPicking(true);
        }
      }
    }
  }

  /** After [이대로 편집 맡기기]: waits for the uploads, then the questions page (uploadsDone with the consent). */
  async function tryFinish() {
    if (!want.current) return;
    const left = rowsRef.current.filter((r) => !dropped(r.key) && (r.state === "wait" || r.state === "send"));
    if (left.length || running.current) {
      setFinishing("다 올라가면 바로 다음으로 넘어가요. 이 화면을 켜 두세요.");
      return;
    }
    if (rowsRef.current.some((r) => !dropped(r.key) && (r.state === "stop" || r.state === "error"))) {
      want.current = false;
      setFinishing("");
      setPicking(false); // the list shows which file stopped and how to go on
      return;
    }
    setFinishing("다음으로 넘어가는 중…");
    await Promise.all([...saving.current]);
    const fd = new FormData();
    fd.set("consent", "on");
    try {
      await finish(fd);
      router.refresh();
    } catch (e) {
      want.current = false;
      setFinishing(e instanceof Error && e.message ? e.message : "잠시 뒤에 다시 눌러 주세요.");
    }
  }

  async function takeOut(key: string) {
    const id = ids.current.get(key);
    if (!id) return;
    await post({ action: "remove", id }).catch(() => {});
    ids.current.delete(key);
    set(key, { state: "out", sent: 0 });
    rowsRef.current = rowsRef.current.map((r) => (r.key === key ? { ...r, state: "out" } : r));
  }

  function onDrop(key: string, out: boolean) {
    setItems((xs) => xs.map((x) => (x.key === key ? { ...x, dropped: out } : x)));
    itemsRef.current = itemsRef.current.map((x) => (x.key === key ? { ...x, dropped: out } : x));
    const row = rowsRef.current.find((r) => r.key === key);
    if (out && row?.state === "done") void takeOut(key).then(() => router.refresh());
    if (!out && row && (row.state === "out" || row.state === "wait")) {
      set(key, { state: "wait", sent: 0 });
      rowsRef.current = rowsRef.current.map((r) => (r.key === key ? { ...r, state: "wait" } : r));
      void pump();
    }
  }

  function onParts(key: string, parts: Part[]) {
    setItems((xs) => xs.map((x) => (x.key === key ? { ...x, parts } : x)));
    itemsRef.current = itemsRef.current.map((x) => (x.key === key ? { ...x, parts } : x));
    savePick(key);
  }

  function pick(list: FileList | null) {
    if (!list?.length) return;
    const chosen = Array.from(list);
    const add: Row[] = chosen.map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, name: f.name, size: f.size, sent: 0, state: "wait" }));
    chosen.forEach((f, i) => files.current.set(add[i].key, f));
    const isPhoto = (f: File) => f.type.startsWith("image/") || /\.(heic|jpe?g|png)$/i.test(f.name);
    const newItems: PickItem[] = chosen.map((f, i) => ({ key: add[i].key, file: f, photo: isPhoto(f), parts: [], dropped: false }));
    rowsRef.current = [...rowsRef.current.filter((r) => r.state !== "done" && r.state !== "out"), ...add];
    setRows(rowsRef.current);
    const start = itemsRef.current.length;
    itemsRef.current = [...itemsRef.current, ...newItems];
    setItems(itemsRef.current);
    setAt(start);
    pickWhenUp.current = true;
    void pump();
  }

  const upRows = rows.filter((r) => r.state !== "out");
  const sentAll = upRows.reduce((n, r) => n + r.sent, 0);
  const sizeAll = upRows.reduce((n, r) => n + r.size, 0);
  const doneN = upRows.filter((r) => r.state === "done").length;
  // Tim 2026-12-12: a file that stopped used to read "다 올라갔어요 (0개)" on the 고르기 screen, as if all was well
  const stoppedN = upRows.filter((r) => (r.state === "stop" || r.state === "error") && !items.find((x) => x.key === r.key)?.dropped).length;
  const progress = busy
    ? `올리는 중 ${doneN}/${upRows.length} · ${sizeAll ? Math.floor((sentAll / sizeAll) * 100) : 0}%`
    : stoppedN
      ? `올리지 못한 파일이 ${stoppedN}개 있어요`
      : upRows.length
        ? `다 올라갔어요 (${doneN}개)`
        : "";

  if (picking)
    return (
      <div className="k-clipup">
        <ClipPick
          items={items}
          at={at}
          setAt={setAt}
          onParts={onParts}
          onDrop={onDrop}
          onClose={() => setPicking(false)}
          onFinish={() => {
            want.current = true;
            void tryFinish();
          }}
          finishing={finishing}
          keepDays={keepDays}
          progress={progress}
          stopped={stoppedN}
        />
      </div>
    );

  const pct = sizeAll ? Math.floor((sentAll / sizeAll) * 100) : 0;
  return (
    <div className="k-clipup">
      {busy && (
        <div className="k-upnow" role="status" aria-live="polite">
          <h2>영상을 올리고 있어요</h2>
          <p className="k-upnow-pct">{pct}%</p>
          <span className="k-upnow-bar" aria-hidden>
            <i style={{ width: `${pct}%` }} />
          </span>
          <p>
            {upRows.length}개 중 {doneN}개 다 올라갔어요 · {mb(sentAll)} / {mb(sizeAll)}
          </p>
          <p className="k-mute k-small">다 올라가면 장면 고르기 화면이 바로 열려요. 그동안 이 화면을 켜 두세요. 화면이 꺼지면 같은 파일을 다시 고르시면 이어서 올려요.</p>
        </div>
      )}
      <input
        ref={input}
        type="file"
        multiple
        accept="video/*,image/*"
        style={{ display: "none" }}
        onChange={(e) => pick(e.target.files)}
      />
      <button type="button" className="k-btn k-primary" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "올리는 중…" : unfinished.length ? "영상 더 고르기 · 이어서 올리기" : "영상·사진 고르기"}
      </button>
      {!busy && <GooglePhotos token={token} mode={google} disabled={busy} />}
      {unfinished.length > 0 && !busy && (
        <p className="k-warn" style={{ marginTop: 10 }}>
          다 올라가지 않은 파일이 {unfinished.length}개 있어요: {unfinished.map((u) => u.name).join(", ")}. 같은 파일을 다시 고르시면 멈춘 곳부터 이어서 올려요.
        </p>
      )}
      {!busy && (
        <p className="k-mute k-small" style={{ marginTop: 8 }}>
          사진첩에서 고르신 뒤 오른쪽 위 ✓는 한 번만 누르세요. 아이폰이 영상을 넘겨줄 준비를 하느라 잠시(긴 영상은 1~2분) 그대로 있을 수 있어요.
        </p>
      )}
      {items.length > 0 && !busy && (
        <button type="button" className="k-link" onClick={() => setPicking(true)} style={{ marginTop: 8 }}>
          고른 곳 다시 보기
        </button>
      )}
      {upRows.length > 0 && (
        <ul className="k-clipbars" aria-live="polite">
          {upRows.map((r) => (
            <li key={r.key} className={r.state}>
              <span className="n">{r.name}</span>
              <span className="s">
                {r.state === "done" ? "다 올라갔어요" : r.state === "wait" ? (items.find((x) => x.key === r.key)?.dropped ? "뺀 영상이라 올리지 않아요" : "기다리는 중") : r.state === "send" ? `${mb(r.sent)} / ${mb(r.size)}` : r.msg}
              </span>
              <span className="bar" aria-hidden>
                <i style={{ width: `${r.size ? Math.round((r.sent / r.size) * 100) : 0}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 3절: the customer's time zone, for the times in file names (a hidden field). */
export function TzInput() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    try {
      if (ref.current) ref.current.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {}
  }, []);
  return <input ref={ref} type="hidden" name="tz" defaultValue="" />;
}
