import { after, NextResponse } from "next/server";
import { logEvent } from "@/lib/flow";
import { db } from "@/lib/db";
import { isAdmin, resolveToken } from "@/lib/access";
import { loadFile, signedUrl, usesBlob } from "@/lib/storage";
import { currentAccount } from "@/lib/customer";

/** Private files: only the project's own link or the admin may read them. */
export async function GET(request: Request, ctx: RouteContext<"/api/file/[kind]/[id]">) {
  const { kind, id } = await ctx.params;
  const token = new URL(request.url).searchParams.get("t");
  // Tim 2026-12-04: the customer downloads the finished video and thumbnails ("dl=1")
  const download = new URL(request.url).searchParams.get("dl") === "1";

  let file: { projectId: string; path: string; mime: string; uploader?: string | null } | null = null;
  if (kind === "showing") {
    const s = await db.showing.findUnique({ where: { id } });
    if (s) file = { projectId: s.projectId, path: s.filePath, mime: s.mime };
  } else if (kind === "video") {
    const pr = await db.project.findUnique({ where: { id } });
    if (pr?.autoVideoPath) file = { projectId: pr.id, path: pr.autoVideoPath, mime: "video/mp4" };
  } else if (kind === "card") {
    // screen C (C4): the speaking card picture, for the preview on the photo page
    const pr = await db.project.findUnique({ where: { id } });
    if (pr?.talkCardPath) file = { projectId: pr.id, path: pr.talkCardPath, mime: /\.jpe?g$/i.test(pr.talkCardPath) ? "image/jpeg" : "image/png" };
  } else if (kind === "broll") {
    // screen C (C4b): an AI B-roll picture, for the customer's 영상 확인 (to take it out)
    const b = await db.broll.findUnique({ where: { id } });
    if (b?.filePath) file = { projectId: b.projectId, path: b.filePath, mime: "image/jpeg" };
  } else if (kind === "asset") {
    const a = await db.sceneAsset.findUnique({ where: { id }, include: { scene: { include: { scenario: true } } } });
    if (a) file = { projectId: a.scene.scenario.projectId, path: a.filePath, mime: a.mime, uploader: a.participantId };
  } else if (kind === "thumb") {
    // v9 YouTube thumbnails: /api/file/thumb/<projectId>-<n>
    const [pid, n] = id.split("-");
    const pack = await db.youtubePack.findUnique({ where: { projectId: pid } });
    const path = Array.isArray(pack?.thumbs) ? (pack.thumbs as string[])[Number(n)] : undefined;
    if (pack && path) file = { projectId: pack.projectId, path, mime: "image/png" };
  } else if (kind === "read") {
    // Tim 2026-12-06: 3 대본 녹음 · [내 목소리] — one part of the decided script, read by the customer
    const r = await db.scriptRead.findUnique({ where: { id } });
    if (r) file = { projectId: r.projectId, path: r.audioPath, mime: r.audioMime };
  } else if (kind === "editdraft") {
    // ③ 영상 편집 · 편집 확인: the draft of one edit plan
    const e = await db.editPlan.findUnique({ where: { id } });
    if (e?.draftKey) file = { projectId: e.projectId, path: e.draftKey, mime: "video/mp4" };
  } else if (kind === "editthumb") {
    // /api/file/editthumb/<planId>~<shotId>: one shot's picture in the draft
    const [pid, shot] = id.split("~");
    const e = await db.editPlan.findUnique({ where: { id: pid } });
    const path = Array.isArray(e?.thumbs) ? (e.thumbs as { shot: string; key: string }[]).find((t) => t.shot === shot)?.key : undefined;
    if (e && path) file = { projectId: e.projectId, path, mime: "image/jpeg" };
  } else if (kind === "voice") {
    const t = await db.telling.findUnique({ where: { id } });
    if (t?.audioPath) file = { projectId: t.projectId, path: t.audioPath, mime: t.audioMime ?? "audio/webm" };
  }
  if (!file) return new NextResponse("Not found", { status: 404 });

  const admin = await isAdmin();
  let allowed = admin;
  if (!allowed && token) {
    const found = await resolveToken(token);
    allowed = found?.project.id === file.projectId;
    // DEC-008: only the customer's own link (old family links see nothing).
    if (allowed && found?.participant.role !== "subject") allowed = false;
  }
  // Tim 2026-12-11: 내 영상 — the logged-in customer plays and downloads their own finished video from the list
  // Tim 2026-12-16: and sees its picture there (thumb, or editthumb for ③ 영상 편집)
  if (!allowed && (kind === "video" || kind === "thumb" || kind === "editthumb")) {
    const a = await currentAccount();
    if (a) allowed = (await db.project.findUnique({ where: { id: file.projectId }, select: { accountId: true } }))?.accountId === a.id;
  }
  if (!allowed) return new NextResponse("Not found", { status: 404 });
  // Tim 2026-12-12 시범 숫자: the customer opened or saved the finished video (not Tim; once per 30 minutes)
  if (kind === "video" && !admin) after(() => countVideoOpen(file.projectId, download));

  // Production (Vercel Blob): the check above is done, so send the browser to a short-lived link.
  // Vercel functions cannot answer with more than 4.5 MB, and Blob handles byte ranges itself.
  if (usesBlob()) {
    const url = new URL(await signedUrl(file.path));
    if (download) url.searchParams.set("download", "1"); // Vercel Blob: download instead of showing
    return NextResponse.redirect(url.toString(), { status: 302, headers: { "Cache-Control": "private, no-store" } });
  }
  // a file the database names but storage does not have (Tim 2026-12-18: a recording made through another local
  // checkout): "not found", not a server error
  const data = await loadFile(file.path).catch(() => null);
  if (!data) return new NextResponse("Not found", { status: 404 });
  const name = kind === "video" ? "sayandkeep-video.mp4" : kind === "thumb" ? `thumbnail-${Number(id.split("-")[1]) + 1}.png` : "file";
  const headers: Record<string, string> = { "Content-Type": file.mime, "Cache-Control": "private, no-store", "Accept-Ranges": "bytes" };
  if (download) headers["Content-Disposition"] = `attachment; filename="${name}"`;
  // iPhone Safari plays video/audio only with byte ranges.
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (range) {
    const size = data.length;
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    return new NextResponse(new Uint8Array(data.subarray(start, end + 1)), {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }
  return new NextResponse(new Uint8Array(data), { headers: { ...headers, "Content-Length": String(data.length) } });
}

async function countVideoOpen(projectId: string, download: boolean) {
  const type = download ? "video_downloaded" : "video_opened";
  const recent = await db.event.findFirst({ where: { projectId, type, createdAt: { gt: new Date(Date.now() - 30 * 60_000) } }, select: { id: true } });
  if (!recent) await logEvent(projectId, type);
}
