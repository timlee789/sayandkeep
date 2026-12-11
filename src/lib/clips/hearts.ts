/**
 * DEC-053 (Tim 2026-12-10) — the customer picks the parts to use while uploading.
 * Tim (second answer): "하트 누른 시점에서 앞으로 3초는 너무 긴 것 같아요. 앞으로 1초 정도로 하고 뒤로는 유저가
 * 어디까지 사용하라고 지정을 할 수 있으면 좋겠어요 … 한 비디오에서 여러 번 시작과 끝을 정할 수 있도록."
 *   [여기부터] → the piece starts 1 s before the press; [여기까지] → it ends at the press. Many pieces per video.
 *   A start with no end (the customer went on): the piece runs openSec from the start.
 *   A video with pieces: only those pieces are used (no other scene from it); "맡길게요" videos are chosen by us.
 * No server imports: the upload screen (browser) uses this too.
 */
export const MARK = { beforeSec: 1, openSec: 6, minSec: 1, photoSec: 3.5, maxSec: 1200 };

export type Piece = { in: number; out: number };
export type Pick = { pieces: Piece[] };

/** The saved pick (also the first form, { hearts: [s] }: a heart was 1 s before to openSec after). */
export function asPick(v: unknown): Pick | null {
  const o = v as { pieces?: unknown; hearts?: unknown } | null;
  let raw: Piece[] = [];
  if (Array.isArray(o?.pieces)) raw = o.pieces.map((p: { in?: unknown; out?: unknown }) => ({ in: Number(p?.in), out: Number(p?.out) }));
  else if (Array.isArray(o?.hearts)) raw = o.hearts.map((t) => ({ in: Math.max(0, Number(t) - MARK.beforeSec), out: Number(t) + MARK.openSec - MARK.beforeSec }));
  const pieces = raw.filter((p) => Number.isFinite(p.in) && Number.isFinite(p.out) && p.in >= 0 && p.out > p.in);
  return pieces.length ? { pieces } : null;
}

/** The pieces to use from one file: inside the video, at least minSec, overlapping ones joined, in time order. */
export function piecesOf(pick: Pick | null, durationSec: number | null, photo = false): Piece[] {
  if (!pick?.pieces.length) return [];
  if (photo) return [{ in: 0, out: MARK.photoSec }];
  const dur = durationSec && durationSec > 0 ? durationSec : Infinity;
  const out: Piece[] = [];
  for (const p of [...pick.pieces].sort((a, b) => a.in - b.in)) {
    const a = Math.max(0, p.in);
    const b = Math.min(dur, p.out);
    if (b - a < MARK.minSec) continue;
    const last = out[out.length - 1];
    if (last && a <= last.out) last.out = Math.max(last.out, b);
    else out.push({ in: a, out: b });
  }
  return out.map((p) => ({ in: +p.in.toFixed(1), out: +p.out.toFixed(1) }));
}

export const piecesSec = (pieces: Piece[]) => pieces.reduce((n, p) => n + p.out - p.in, 0);

/**
 * DEC-054: the customer does not pick a length. The AI's length (the target, Plan.maxSec) comes from the videos left
 * to us ("맡길게요"): up to 15 minutes of them → 3 minutes, up to 45 → 5, more → 10. The customer's own parts go on
 * top of it. Everything together at most maxSec (20 minutes); parts alone past it are not taken (the screens say so).
 */
export type TargetFile = { kind: string; durationSec: number | null; size?: number | bigint | null; pick?: unknown };
export function aiBaseSec(leftVideoSec: number, leftPhotos: number) {
  if (leftVideoSec <= 0) return leftPhotos ? Math.min(180, Math.round(leftPhotos * 4)) : 0;
  if (leftVideoSec <= 15 * 60) return 180;
  if (leftVideoSec <= 45 * 60) return 300;
  return 600;
}
export function clipsTarget(files: TargetFile[], maxSec: number) {
  const marked = files.filter((f) => asPick(f.pick));
  const left = files.filter((f) => !asPick(f.pick));
  const leftVideos = left.filter((f) => f.kind === "video");
  // a browser that could not read a video's length: about 8 MB a second for phone 4K (the worker measures it later)
  const leftVideoSec = leftVideos.reduce((n, f) => n + (f.durationSec ?? Number(f.size ?? 0) / 8e6), 0);
  const picked = piecesSec(marked.flatMap((f) => piecesOf(asPick(f.pick), f.durationSec, f.kind === "photo")));
  const base = aiBaseSec(leftVideoSec, left.length - leftVideos.length);
  return { picked, base, target: Math.min(maxSec, Math.round(picked + base)), over: picked > maxSec, marked: marked.length };
}
