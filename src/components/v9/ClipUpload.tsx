"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ClipPick, type Part, type PickItem } from "./ClipPick";
import { GooglePhotos } from "./GooglePhotos";
import { CLIP_MAX_FILES, REFUSE, refuseReason } from "@/lib/clips/limits";
import { MARK } from "@/lib/clips/hearts";

/**
 * DEC-050 ③ 영상 편집 · 2절 올리기 (휴대폰): pick many videos and photos at once, a bar per file, and when the
 * connection breaks [이어서 올리기] (pick the same file again — the parts already sent are kept).
 * Production: the file goes straight to Vercel Blob in parts (multipart; the state is kept in this browser).
 * Development: 8 MB parts to /api/p/<token>/clip (PUT).
 * DEC-053: the 고르기 screen (ClipPick); a file left out there is taken out again, the parts picked
 * ([여기부터]…[여기까지]) are saved with the file.
 * Tim 2026-12-12 (1번): after the iPhone's ✓ the customer first sees one big upload screen; when every file is up,
 * the 고르기 screen opens by itself. A file that stopped keeps the list (with the reason) instead.
 * Tim 2026-12-13:
 *   D1 the same file picked again (name + size + time) takes the place of its stopped row (no second row, no second
 *      video on the 고르기 screen); a file already here is not sent twice.
 *   D2 a file that cannot be taken (type, 4 GB, the 151st, over 60 minutes) is checked here first and by the server;
 *      its row says why and it is left out — it never holds back the finish. A stopped file has [빼기].
 *   D11 one finish ([이대로 편집 맡기기], here and at the end of 고르기), the consent asked once (kept on this phone),
 *      and the files already up (Google 포토 too) counted.
 * States: "stop" = broke on the way (pick it again or [빼기]; holds the finish), "error" = cannot be taken (left out).
 */
type Row = { key: string; sig: string; name: string; size: number; sent: number; state: "wait" | "send" | "done" | "stop" | "error" | "out"; msg?: string };
/** D2: the server said this file cannot be taken (the reason is its message). */
class Refused extends Error {}
const sigOf = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;
const refusedMsg = (reason: string) => `이 파일은 받을 수 없어요 (${reason}) — 빼고 계속할게요`;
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
  have = 0,
  uploaded = 0,
  children,
}: {
  token: string;
  /** Tim 2026-12-12: [Google 포토에서 가져오기] — "off" · "test" (phones that turned it on) · "all" */
  google?: "off" | "test" | "all";
  unfinished: { name: string; size: number }[];
  /** uploadsDone (consent "on") — Tim 2026-12-10: the 고르기 summary finishes in one tap; D11: a problem comes back as words */
  finish: (formData: FormData) => Promise<{ error?: string } | void>;
  keepDays: number;
  /** D2: the story's files on the server (not taken out), for the 150-file limit */
  have?: number;
  /** D11: the files already up on the server (this phone's, earlier ones, Google 포토) */
  uploaded?: number;
  /** the list of files already up (server), shown above the one finish */
  children?: ReactNode;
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
  // D11: the consent once — kept on this phone for this video, so the second finish does not ask again
  const agreeKey = `sak-clip-agree-${token}`;
  const [agree, setAgreeState] = useState(false);
  const setAgree = (on: boolean) => {
    setAgreeState(on);
    try {
      if (on) localStorage.setItem(agreeKey, "on");
      else localStorage.removeItem(agreeKey);
    } catch {}
  };
  useEffect(() => {
    // read after the first paint (the page is drawn on the server without this phone's answer)
    const t = setTimeout(() => {
      try {
        if (localStorage.getItem(agreeKey) === "on") setAgreeState(true);
      } catch {}
    }, 0);
    return () => clearTimeout(t);
  }, [agreeKey]);
  // D1: files picked again that were already here
  const [note, setNote] = useState("");
  const [finishError, setFinishError] = useState("");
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
    const res = await fetch(api, {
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
    });
    const start = (await res.json().catch(() => ({}))) as Start & { refused?: boolean };
    if (start.refused) throw new Refused(start.error || REFUSE.type);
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
          if (e instanceof Refused) {
            // D2: cannot be taken — said on its row, left out (not on the 고르기 screen, never holds the finish)
            set(row.key, { state: "error", msg: refusedMsg(msg) });
            rowsRef.current = rowsRef.current.map((r) => (r.key === row.key ? { ...r, state: "error" } : r));
            forget(row.key);
            continue;
          }
          // the reason goes to the server log (nothing shown to the customer changes)
          void post({ action: "fail", id: ids.current.get(row.key), step: stepOf.current.get(row.key), name: file.name, size: file.size, msg: msg || String(e) }).catch(() => {});
          const network = !msg || /fetch|network|part|Failed/i.test(msg);
          const say = `${network ? "연결이 끊겼어요." : msg} 같은 파일을 다시 고르시면 이어서 올려요. 빼고 하시려면 [빼기]를 눌러 주세요.`;
          set(row.key, { state: "stop", msg: say });
          rowsRef.current = rowsRef.current.map((r) => (r.key === row.key ? { ...r, state: "stop" } : r));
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
          const stopped = rowsRef.current.some((r) => r.state === "stop" && !dropped(r.key));
          if (!stopped && itemsRef.current.length) setPicking(true);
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
    // D2: a file that cannot be taken ("error") is left out; only one that broke on the way waits for the customer
    if (rowsRef.current.some((r) => !dropped(r.key) && r.state === "stop")) {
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
      const r = await finish(fd);
      if (r?.error) {
        want.current = false;
        setFinishing("");
        setFinishError(r.error);
        return;
      }
      router.refresh();
    } catch {
      want.current = false;
      setFinishing("");
      setFinishError("잠시 뒤에 다시 눌러 주세요.");
    }
  }

  /** D2: a file that cannot be taken is not on the 고르기 screen. */
  function forget(key: string) {
    const i = itemsRef.current.findIndex((x) => x.key === key);
    if (i < 0) return;
    itemsRef.current = itemsRef.current.filter((x) => x.key !== key);
    setItems(itemsRef.current);
    setAt((a) => (i < a ? a - 1 : a));
  }

  /** D2: [빼기] on a file that stopped — taken out, the rest goes on without it. */
  async function dropRow(key: string) {
    setItems((xs) => xs.map((x) => (x.key === key ? { ...x, dropped: true } : x)));
    itemsRef.current = itemsRef.current.map((x) => (x.key === key ? { ...x, dropped: true } : x));
    if (ids.current.has(key)) await takeOut(key);
    else {
      set(key, { state: "out", sent: 0 });
      rowsRef.current = rowsRef.current.map((r) => (r.key === key ? { ...r, state: "out" } : r));
    }
    router.refresh();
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
    const isPhoto = (f: File) => f.type.startsWith("image/") || /\.(heic|jpe?g|png)$/i.test(f.name);
    const add: Row[] = [];
    const newItems: PickItem[] = [];
    const again = new Map<string, File>(); // D1: an earlier row (stopped, or taken out) → this file in its place
    let twice = 0;
    // D2: the 150 files — on the server, and the ones picked here that have not reached it yet
    let room = CLIP_MAX_FILES - have - rowsRef.current.filter((r) => (r.state === "wait" || r.state === "send" || r.state === "stop") && !ids.current.has(r.key)).length;
    Array.from(list).forEach((f, i) => {
      const sig = sigOf(f);
      const old = rowsRef.current.find((r) => r.sig === sig);
      if (old && (old.state === "stop" || old.state === "out")) {
        again.set(old.key, f);
        return;
      }
      if (old || add.some((r) => r.sig === sig)) {
        twice++;
        return;
      }
      const key = `${Date.now()}-${i}-${f.name}`;
      const reason = refuseReason(f.name, f.type, f.size) || (room <= 0 ? REFUSE.count : "");
      if (reason) {
        add.push({ key, sig, name: f.name, size: f.size, sent: 0, state: "error", msg: refusedMsg(reason) });
        return;
      }
      room--;
      files.current.set(key, f);
      add.push({ key, sig, name: f.name, size: f.size, sent: 0, state: "wait" });
      newItems.push({ key, file: f, photo: isPhoto(f), parts: [], dropped: false });
    });
    for (const [key, f] of again) files.current.set(key, f);
    rowsRef.current = [
      ...rowsRef.current
        .filter((r) => (r.state !== "done" && r.state !== "out" && r.state !== "error") || again.has(r.key))
        .map((r) => (again.has(r.key) ? { ...r, state: "wait" as const, sent: 0, msg: undefined } : r)),
      ...add,
    ];
    setRows(rowsRef.current);
    itemsRef.current = itemsRef.current.map((x) => (again.has(x.key) ? { ...x, file: again.get(x.key)!, dropped: false } : x));
    const start = itemsRef.current.length;
    itemsRef.current = [...itemsRef.current, ...newItems];
    setItems(itemsRef.current);
    setNote(twice ? `이미 고르신 파일 ${twice}개는 다시 올리지 않아요.` : "");
    if (newItems.length || again.size) {
      const firstAgain = itemsRef.current.findIndex((x) => again.has(x.key));
      setAt(newItems.length ? start : Math.max(0, firstAgain));
      pickWhenUp.current = true;
    }
    void pump();
  }

  const upRows = rows.filter((r) => r.state !== "out");
  const sentAll = upRows.reduce((n, r) => n + r.sent, 0);
  const sizeAll = upRows.reduce((n, r) => n + r.size, 0);
  const doneN = upRows.filter((r) => r.state === "done").length;
  // Tim 2026-12-12: a file that stopped used to read "다 올라갔어요 (0개)" on the 고르기 screen, as if all was well
  const stoppedN = upRows.filter((r) => r.state === "stop" && !items.find((x) => x.key === r.key)?.dropped).length;
  const refusedN = upRows.filter((r) => r.state === "error").length;
  // D11: the files up on the server that are not on this phone's 고르기 screen (Google 포토, an earlier visit)
  const others = Math.max(0, uploaded - rows.filter((r) => r.state === "done" && !items.find((x) => x.key === r.key)?.dropped).length);
  // DEC-054: the parts picked here, at most 20 minutes (the questions page checks the saved ones again)
  const pickedSec = items.filter((x) => !x.dropped).reduce((n, x) => n + x.parts.reduce((m, p) => m + p.out - p.in, 0), 0);
  const overMax = pickedSec > MARK.maxSec;
  const progress = busy
    ? `올리는 중 ${doneN}/${upRows.length} · ${sizeAll ? Math.floor((sentAll / sizeAll) * 100) : 0}%`
    : stoppedN
      ? `올리지 못한 파일이 ${stoppedN}개 있어요`
      : upRows.length
        ? `다 올라갔어요 (${doneN}개)`
        : "";

  function onFinish() {
    setFinishError("");
    want.current = true;
    void tryFinish();
  }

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
          onFinish={onFinish}
          finishing={finishing}
          finishError={finishError}
          keepDays={keepDays}
          progress={progress}
          stopped={stoppedN}
          refused={refusedN}
          others={others}
          agree={agree}
          setAgree={setAgree}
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
      {note && !busy && (
        <p className="k-mute k-small" style={{ marginTop: 8 }}>
          {note}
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
                {r.state === "stop" && !busy && (
                  <>
                    {" "}
                    <button type="button" className="k-tlink" onClick={() => void dropRow(r.key)}>
                      빼기
                    </button>
                  </>
                )}
              </span>
              <span className="bar" aria-hidden>
                <i style={{ width: `${r.size ? Math.round((r.sent / r.size) * 100) : 0}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {children}
      {!busy && (uploaded > 0 || doneN > 0) && (
        // D11 (Tim 2026-12-13): the one finish, the same as at the end of 고르기; the consent only if not given yet
        <div style={{ marginTop: 18 }}>
          {stoppedN > 0 && <p className="k-warn">올라가지 않은 파일이 {stoppedN}개 있어요. 같은 파일을 다시 고르시거나 [빼기]를 눌러 주세요.</p>}
          {overMax && <p className="k-warn">고르신 곳이 {Math.round(MARK.maxSec / 60)}분을 넘어요. [고른 곳 다시 보기]에서 줄여 주세요.</p>}
          {agree ? (
            <p className="k-mute k-small">✓ 원본은 이 영상에만 쓰고, 받으신 뒤 {keepDays}일에 지우는 데 동의하셨어요.</p>
          ) : (
            <label className="k-checkrow">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} disabled={!!finishing} />
              <span className="k-small">
                올린 영상과 사진은 이 영상을 만드는 데만 써요. 영상을 받으신 뒤 {keepDays}일이 지나면 원본은 지워요(7일 전에 문자로 알려 드려요). 이렇게 하는 데 동의해요.
              </span>
            </label>
          )}
          <button type="button" className="k-btn k-primary" onClick={onFinish} disabled={!agree || overMax || stoppedN > 0 || !!finishing}>
            {finishing ? "잠시만요…" : "이대로 편집 맡기기"}
          </button>
          {finishing && <p className="k-mute k-small">{finishing}</p>}
          {finishError && <p className="k-warn">{finishError}</p>}
          {!agree && !finishing && <p className="k-mute k-small">동의에 표시하시면 눌러져요.</p>}
        </div>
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
