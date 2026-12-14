import { NextResponse } from "next/server";
import { mkdir, readdir, rm, stat, writeFile, open } from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { resolveToken } from "@/lib/access";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { logEvent } from "@/lib/flow";
import { diskRoot, fileInfo, newKey, removeFile, usesBlob } from "@/lib/storage";
import { R2_PREFIX, r2Abort, r2Finish, r2Parts, r2SignParts, r2Start, usesR2 } from "@/lib/r2";
import { CLIP_MAX_BYTES, CLIP_MAX_FILES, CLIP_MAX_VIDEO_SEC, CLIP_PART_BYTES, REFUSE, clipMime, kindOfMime } from "@/lib/clips/common";

/**
 * DEC-050 ③ 영상 편집 · 2절 올리기: many big files (one up to 4 GB), resumable.
 *   GET                         → the story's files so far (to show them and to go on with an unfinished one)
 *   POST {action:"start", name, type, size, durationSec?, lastModified?}
 *        → { id, key, mode: "blob", token } — the browser uploads in parts straight to Vercel Blob (multipart)
 *        → { id, key, mode: "disk", have: [part numbers] } — development on the Mac: PUT each 8 MB part here
 *        The same file again (name + size, not finished) gives the same id: [이어서 올리기].
 *        A file that cannot be taken → 415/413/400 { error, refused: true } with a short reason (D2, Tim 2026-12-13:
 *        the phone shows "이 파일은 받을 수 없어요 (reason)" and goes on without it; the same words as limits.ts).
 *        → { id, key, mode: "r2", have: [part numbers] } — DEC-050: R2 set up (production): the original goes to R2
 *   POST {action:"sign", id, parts:[n…]} (R2) → { urls: [{ n, url }] } — the browser PUTs each 8 MB part to its link
 *   PUT  ?id=&part=n  (disk only) one part, raw bytes
 *   POST {action:"done", id}    → checks the file is all there; status "uploaded"
 *   POST {action:"pick", id, pieces:[{in,out}…]} → DEC-053: the parts the customer picked in this file
 *   POST {action:"remove", id}  → takes a file out (only while uploading; also the picker's [이 영상 빼기])
 *   POST {action:"fail", id?, step, msg} → the browser could not send a file (logged, so we can see why; Tim 2026-12-12)
 * Only the customer's own link, only while the story is at 1 영상 올리기.
 */
async function story(token: string) {
  const found = await resolveToken(token);
  if (!found || found.participant.role !== "subject" || found.project.videoKind !== "clips") return null;
  return found.project;
}
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
const refuse = (reason: string, status: number) => NextResponse.json({ error: reason, refused: true }, { status });
const partsDir = (clipId: string) => path.join(diskRoot(), ".parts", clipId.replace(/[^A-Za-z0-9_-]/g, ""));

async function havePartsOnDisk(clipId: string) {
  try {
    return (await readdir(partsDir(clipId))).filter((f) => /^\d+$/.test(f)).map(Number).sort((a, b) => a - b);
  } catch {
    return [];
  }
}

export async function GET(_req: Request, ctx: RouteContext<"/api/p/[token]/clip">) {
  const p = await story((await ctx.params).token);
  if (!p) return bad("링크를 쓸 수 없어요.", 404);
  const clips = await db.clip.findMany({ where: { projectId: p.id, status: { notIn: ["removed"] } }, orderBy: { order: "asc" } });
  return NextResponse.json({
    status: p.status,
    clips: await Promise.all(
      clips.map(async (c) => ({
        id: c.id,
        name: c.name,
        size: Number(c.size),
        kind: c.kind,
        status: c.status,
        durationSec: c.durationSec,
        have: c.status === "uploading" && !usesBlob() ? await havePartsOnDisk(c.id) : undefined,
      })),
    ),
  });
}

export async function PUT(req: Request, ctx: RouteContext<"/api/p/[token]/clip">) {
  if (usesBlob()) return bad("not here");
  const p = await story((await ctx.params).token);
  if (!p) return bad("링크를 쓸 수 없어요.", 404);
  const u = new URL(req.url);
  const id = u.searchParams.get("id") ?? "";
  const part = Number(u.searchParams.get("part"));
  const clip = await db.clip.findFirst({ where: { id, projectId: p.id, status: "uploading" } });
  if (!clip || !Number.isInteger(part) || part < 1 || part > Math.ceil(CLIP_MAX_BYTES / CLIP_PART_BYTES) + 1) return bad("올릴 수 없어요.");
  const body = Buffer.from(await req.arrayBuffer());
  if (body.length > CLIP_PART_BYTES) return bad("조각이 너무 커요.");
  await mkdir(partsDir(clip.id), { recursive: true });
  await writeFile(path.join(partsDir(clip.id), String(part)), body);
  return NextResponse.json({ ok: true, part });
}

export async function POST(req: Request, ctx: RouteContext<"/api/p/[token]/clip">) {
  const p = await story((await ctx.params).token);
  if (!p) return bad("링크를 쓸 수 없어요.", 404);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "");
  if (p.status !== "clips_upload") return bad("지금은 영상을 올릴 수 없어요.", 409);

  if (action === "fail") {
    // Tim 2026-12-12: an upload that stops in the phone left no trace; now the reason is in the logs
    const s = (x: unknown, n: number) => String(x ?? "").replace(/[\r\n]+/g, " ").slice(0, n);
    console.error(`[clip upload failed] project=${p.id} clip=${s(body.id, 40)} step=${s(body.step, 20)} file=${s(body.name, 80)} size=${s(body.size, 16)} msg=${s(body.msg, 200)} ua=${s(req.headers.get("user-agent"), 160)}`);
    return NextResponse.json({ ok: true });
  }

  if (action === "start") {
    const name = String(body.name ?? "").slice(0, 200) || "file";
    const size = Number(body.size);
    const mime = clipMime(name, String(body.type ?? ""));
    const durationSec = Number(body.durationSec) > 0 ? Number(body.durationSec) : null;
    if (!mime) return refuse(REFUSE.type, 415);
    if (!Number.isFinite(size) || size <= 0) return refuse(REFUSE.empty, 400);
    if (size > CLIP_MAX_BYTES) return refuse(REFUSE.size, 413);
    // the same file again, not finished yet → go on with it
    const same = await db.clip.findFirst({ where: { projectId: p.id, name, size: BigInt(size), status: "uploading" } });
    const clip =
      same ??
      (await (async () => {
        const all = await db.clip.findMany({ where: { projectId: p.id, status: { notIn: ["removed"] } }, select: { durationSec: true, kind: true } });
        if (all.length >= CLIP_MAX_FILES) return null;
        const videoSec = all.filter((c) => c.kind === "video").reduce((n, c) => n + (c.durationSec ?? 0), 0);
        if (kindOfMime(mime) === "video" && durationSec && videoSec + durationSec > CLIP_MAX_VIDEO_SEC) return "long" as const;
        return db.clip.create({
          data: {
            projectId: p.id,
            key: usesR2() ? R2_PREFIX + newKey(p.id, mime) : newKey(p.id, mime),
            name,
            mime,
            size: BigInt(size),
            kind: kindOfMime(mime),
            durationSec,
            order: all.length + 1,
            upload: { lastModified: Number(body.lastModified) || null },
          },
        });
      })());
    if (clip === null) return refuse(REFUSE.count, 413);
    if (clip === "long") return refuse(REFUSE.long, 413);
    if (usesR2() && clip.key.startsWith(R2_PREFIX)) {
      // R2: one multipart upload per file, kept on the clip so a break can go on where it stopped
      const up = (clip.upload ?? {}) as { uploadId?: string; lastModified?: number | null };
      let parts = up.uploadId ? await r2Parts(clip.key, up.uploadId) : null;
      if (!up.uploadId || parts === null) {
        up.uploadId = await r2Start(clip.key, mime);
        parts = [];
        await db.clip.update({ where: { id: clip.id }, data: { upload: up } });
      }
      const have = parts.filter((x) => (x.Size ?? 0) > 0).map((x) => x.PartNumber!);
      return NextResponse.json({ id: clip.id, key: clip.key, mode: "r2", have, partBytes: CLIP_PART_BYTES, mime });
    }
    if (usesBlob()) {
      const token = await generateClientTokenFromReadWriteToken({
        pathname: clip.key,
        maximumSizeInBytes: CLIP_MAX_BYTES,
        allowedContentTypes: [mime],
        validUntil: Date.now() + 12 * 3600 * 1000,
        addRandomSuffix: false,
        allowOverwrite: true,
      });
      return NextResponse.json({ id: clip.id, key: clip.key, mode: "blob", token, partBytes: CLIP_PART_BYTES, mime });
    }
    return NextResponse.json({ id: clip.id, key: clip.key, mode: "disk", have: await havePartsOnDisk(clip.id), partBytes: CLIP_PART_BYTES, mime });
  }

  const id = String(body.id ?? "");
  const clip = await db.clip.findFirst({ where: { id, projectId: p.id } });
  if (!clip) return bad("파일을 찾을 수 없어요.", 404);

  const uploadId = ((clip.upload ?? {}) as { uploadId?: string }).uploadId;
  const need = Math.ceil(Number(clip.size) / CLIP_PART_BYTES);

  if (action === "sign") {
    // R2: links for the next parts (up to 50 at a time, 2 hours each)
    if (clip.status !== "uploading" || !uploadId) return bad("올릴 수 없어요.");
    const nums = (Array.isArray(body.parts) ? body.parts : []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= need).slice(0, 50);
    return NextResponse.json({ urls: await r2SignParts(clip.key, uploadId, nums) });
  }

  if (action === "done") {
    if (clip.status !== "uploading") return NextResponse.json({ ok: true, status: clip.status });
    if (clip.key.startsWith(R2_PREFIX)) {
      if (!uploadId) return bad("올릴 수 없어요.");
      const r = await r2Finish(clip.key, uploadId, need);
      if (!r.ok) return bad("아직 다 올라가지 않았어요.", 409);
      if (r.size !== Number(clip.size)) return bad("파일이 다 오지 않았어요. 다시 올려 주세요.", 409);
    } else if (!usesBlob()) {
      // put the parts together in order
      const parts = await havePartsOnDisk(clip.id);
      if (parts.length < need || parts[need - 1] !== need) return bad("아직 다 올라가지 않았어요.", 409);
      const abs = path.join(diskRoot(), clip.key);
      await mkdir(path.dirname(abs), { recursive: true });
      const fh = await open(abs, "w");
      try {
        for (let n = 1; n <= need; n++) {
          for await (const chunk of createReadStream(path.join(partsDir(clip.id), String(n)))) await fh.write(chunk as Buffer);
        }
      } finally {
        await fh.close();
      }
      await rm(partsDir(clip.id), { recursive: true, force: true });
      if ((await stat(abs)).size !== Number(clip.size)) return bad("파일이 다 오지 않았어요. 다시 올려 주세요.", 409);
    } else {
      const info = await fileInfo(clip.key);
      if (!info || info.size !== Number(clip.size)) return bad("아직 다 올라가지 않았어요.", 409);
    }
    await db.clip.update({ where: { id: clip.id }, data: { status: "uploaded", upload: undefined } });
    await logEvent(p.id, "clip_uploaded", { clip: clip.id, kind: clip.kind, mb: Math.round(Number(clip.size) / 1e6) });
    return NextResponse.json({ ok: true, status: "uploaded" });
  }

  if (action === "pick") {
    // DEC-053: the parts the customer picked in this file ([{in, out}] seconds; an empty list clears them)
    const pieces = (Array.isArray(body.pieces) ? body.pieces : [])
      .map((p: { in?: unknown; out?: unknown }) => ({ in: +Number(p?.in).toFixed(1), out: +Number(p?.out).toFixed(1) }))
      .filter((p: { in: number; out: number }) => Number.isFinite(p.in) && Number.isFinite(p.out) && p.in >= 0 && p.out > p.in && p.out < 6 * 3600)
      .slice(0, 100);
    await db.clip.update({ where: { id: clip.id }, data: { pick: pieces.length ? { pieces } : Prisma.DbNull } });
    return NextResponse.json({ ok: true });
  }

  if (action === "remove") {
    await db.clip.update({ where: { id: clip.id }, data: { status: "removed" } });
    await rm(partsDir(clip.id), { recursive: true, force: true }).catch(() => {});
    if (uploadId && clip.status === "uploading") await r2Abort(clip.key, uploadId);
    await removeFile(clip.key).catch(() => {});
    return NextResponse.json({ ok: true });
  }
  return bad("unknown");
}
