import { spawn } from "node:child_process";

/**
 * NOT USED in making videos — Tim 2026-12-04 (v07): "몸과 화면이 움직입니다 … 멀미가 날것 처럼 … 이 방법은 아닌것
 * 같아요". Holding the eyes still makes the body and the card move instead. Kept only to MEASURE how much the
 * head moves in a lip-sync clip (stabilizeClip(file) without `out` returns the fit of every frame).
 *
 * Tim 2026-12-04 (② 말하는 영상): "얼굴의 움직임 없이 입만 움직이는 립싱크". The lip-sync model moves the
 * head a little (closer, up/down) even when told not to. This holds the head still without cutting the face
 * apart: every frame is moved and scaled as a whole so that the upper face (hair, forehead, eyes — not the
 * mouth or jaw) lines up with the clip's first frame, which is the card photo. The mouth keeps moving.
 *
 * No extra library: frames come from ffmpeg as raw RGB, the match is a small search (scale + shift) on a
 * grey, quarter-size picture, refined at half size, and the frame is redrawn (bilinear) at full size.
 */

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";

type Fit = { s: number; dx: number; dy: number };

function probe(file: string): Promise<{ w: number; h: number; fps: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate", "-of", "csv=p=0", file]);
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("close", (code) => {
      const [w, h, fps] = out.trim().split(",");
      if (code || !w) reject(new Error(`ffprobe failed on ${file}`));
      else resolve({ w: Number(w), h: Number(h), fps });
    });
  });
}

/** grey picture shrunk by `k` (box average) */
function grey(rgb: Buffer, w: number, h: number, k: number) {
  const W = Math.floor(w / k), H = Math.floor(h / k);
  const g = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let j = 0; j < k; j++)
        for (let i = 0; i < k; i++) {
          const o = ((y * k + j) * w + (x * k + i)) * 3;
          s += rgb[o] * 0.299 + rgb[o + 1] * 0.587 + rgb[o + 2] * 0.114;
        }
      g[y * W + x] = s / (k * k);
    }
  return { g, W, H };
}

/** mean absolute difference over the region, the frame sampled where the fit says (nearest) */
function cost(ref: Float32Array, cur: Float32Array, W: number, H: number, roi: number[], f: Fit, k: number) {
  const [x0, y0, x1, y1] = roi.map((v) => Math.round(v / k));
  const cx = W / 2, cy = H / 2;
  let s = 0, n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const fx = Math.round(cx + f.s * (x - cx) + f.dx / k);
      const fy = Math.round(cy + f.s * (y - cy) + f.dy / k);
      if (fx < 0 || fy < 0 || fx >= W || fy >= H) { s += 64; n++; continue; }
      s += Math.abs(ref[y * W + x] - cur[fy * W + fx]);
      n++;
    }
  return s / n;
}

function search(ref: Float32Array, cur: Float32Array, W: number, H: number, roi: number[], k: number, around: Fit, span: { s: number; ds: number; d: number; dd: number }) {
  let best = around, bestC = cost(ref, cur, W, H, roi, around, k);
  for (let s = around.s - span.s; s <= around.s + span.s + 1e-9; s += span.ds)
    for (let dy = around.dy - span.d; dy <= around.dy + span.d + 1e-9; dy += span.dd)
      for (let dx = around.dx - span.d; dx <= around.dx + span.d + 1e-9; dx += span.dd) {
        const f = { s, dx, dy };
        const c = cost(ref, cur, W, H, roi, f, k);
        if (c < bestC) { bestC = c; best = f; }
      }
  return best;
}

/** redraw the frame so the fitted head sits where it is in the first frame; past the edge → the edge colour (the shirt at the bottom) */
function warp(rgb: Buffer, w: number, h: number, f: Fit) {
  const out = Buffer.alloc(rgb.length);
  const cx = w / 2, cy = h / 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const fx = Math.min(w - 1.001, Math.max(0, cx + f.s * (x - cx) + f.dx));
      const fy = Math.min(h - 1.001, Math.max(0, cy + f.s * (y - cy) + f.dy));
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const ax = fx - x0, ay = fy - y0;
      const o = (y * w + x) * 3;
      for (let c = 0; c < 3; c++) {
        const p00 = rgb[(y0 * w + x0) * 3 + c], p10 = rgb[(y0 * w + x0 + 1) * 3 + c];
        const p01 = rgb[((y0 + 1) * w + x0) * 3 + c], p11 = rgb[((y0 + 1) * w + x0 + 1) * 3 + c];
        out[o + c] = Math.round((p00 * (1 - ax) + p10 * ax) * (1 - ay) + (p01 * (1 - ax) + p11 * ax) * ay);
      }
    }
  return out;
}

/**
 * Hold the head of a lip-sync clip still. `roi` = the part of the picture to match on, in pixels of the clip
 * [x0, y0, x1, y1]: by default the upper face of the 544 px card (hair to just under the eyes).
 * Returns the fit of every frame (to measure how much the head moved). With `out` unset, only measures.
 */
export async function stabilizeClip(input: string, out?: string, roiFrac = [0.24, 0.07, 0.76, 0.46]) {
  const { w, h, fps } = await probe(input);
  const roi = [roiFrac[0] * w, roiFrac[1] * h, roiFrac[2] * w, roiFrac[3] * h];
  const size = w * h * 3;
  const dec = spawn(FFMPEG, ["-v", "error", "-i", input, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const enc = out
    ? spawn(FFMPEG, ["-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-r", fps, "-i", "-", "-i", input, "-map", "0:v", "-map", "1:a?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "copy", out])
    : null;
  const fits: Fit[] = [];
  let ref4: ReturnType<typeof grey> | null = null, ref2: ReturnType<typeof grey> | null = null;
  let last: Fit = { s: 1, dx: 0, dy: 0 };
  let pending = Buffer.alloc(0);
  const done = new Promise<void>((resolve, reject) => {
    const handle = (frame: Buffer) => {
      if (!ref4) {
        ref4 = grey(frame, w, h, 4);
        ref2 = grey(frame, w, h, 2);
        fits.push(last);
        enc?.stdin.write(frame);
        return;
      }
      const c4 = grey(frame, w, h, 4);
      // coarse (quarter size, around the last fit), then fine (half size)
      let f = search(ref4.g, c4.g, c4.W, c4.H, roi, 4, last, { s: 0.03, ds: 0.01, d: 12, dd: 4 });
      const c2 = grey(frame, w, h, 2);
      f = search(ref2!.g, c2.g, c2.W, c2.H, roi, 2, f, { s: 0.008, ds: 0.004, d: 3, dd: 1 });
      last = f;
      fits.push(f);
      enc?.stdin.write(warp(frame, w, h, f));
    };
    dec.stdout.on("data", (d: Buffer) => {
      pending = Buffer.concat([pending, d]);
      while (pending.length >= size) {
        handle(pending.subarray(0, size));
        pending = pending.subarray(size);
      }
    });
    dec.on("close", (code) => {
      if (code) return reject(new Error(`ffmpeg could not read ${input}`));
      if (!enc) return resolve();
      enc.stdin.end();
      enc.on("close", (c) => (c ? reject(new Error(`ffmpeg could not write ${out}`)) : resolve()));
    });
  });
  await done;
  return fits;
}
