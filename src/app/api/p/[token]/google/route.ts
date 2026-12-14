import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { resolveToken } from "@/lib/access";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/flow";
import { newKey } from "@/lib/storage";
import { R2_PREFIX, r2PutStream, usesR2 } from "@/lib/r2";
import { CLIP_MAX_BYTES, CLIP_MAX_FILES, CLIP_PART_BYTES, PHOTO_MIME, clipMime } from "@/lib/clips/common";
import { GP_COOKIE, endPickerSession, getPickerSession, pickedItems, secondsMs, sessionFor } from "@/lib/googlePhotos";

/** A big video is copied in one go; Vercel allows a function this long (Fluid compute). */
export const maxDuration = 300;

/**
 * Tim 2026-12-12 · Google 포토에서 가져오기 (see lib/googlePhotos.ts), only while the story is at 1 영상 올리기:
 *   GET                     → { on, pickerUri, set, pollMs } — is the pick finished?
 *   POST {action:"import"}  → makes a Clip ("uploading") for every picked photo and video → { clips:[{id,name,kind}] }
 *                             A file picked again that did not finish before is in the list again, to copy once more
 *                             (Tim 2026-12-13: "다시 가져오기" works; it used to be skipped as already known).
 *   POST {action:"copy",id} → copies that one file from Google Photos into R2 → { ok } (videos: Google's high-quality copy)
 *   POST {action:"end"}     → closes the picker session and forgets the sign-in
 */
type Gp = { gp: { id: string; url: string; video: boolean }; lastModified: number | null };

async function story(token: string) {
  const found = await resolveToken(token);
  if (!found || found.participant.role !== "subject" || found.project.videoKind !== "clips") return null;
  return found.project;
}
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });

export async function GET(_req: Request, ctx: RouteContext<"/api/p/[token]/google">) {
  const token = (await ctx.params).token;
  const p = await story(token);
  if (!p) return bad("링크를 쓸 수 없어요.", 404);
  const s = sessionFor((await cookies()).get(GP_COOKIE)?.value, token);
  if (!s || p.status !== "clips_upload") return NextResponse.json({ on: false });
  try {
    const ps = await getPickerSession(s.at, s.sid);
    return NextResponse.json({ on: true, pickerUri: s.uri, set: !!ps.mediaItemsSet, pollMs: Math.max(3000, secondsMs(ps.pollingConfig?.pollInterval, 5000)) });
  } catch (e) {
    console.error(`[google photos] poll failed project=${p.id} ${(e as Error).message?.slice(0, 200)}`);
    return NextResponse.json({ on: false });
  }
}

export async function POST(req: Request, ctx: RouteContext<"/api/p/[token]/google">) {
  const token = (await ctx.params).token;
  const p = await story(token);
  if (!p) return bad("링크를 쓸 수 없어요.", 404);
  if (p.status !== "clips_upload") return bad("지금은 영상을 올릴 수 없어요.", 409);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "");
  const jar = await cookies();
  const s = sessionFor(jar.get(GP_COOKIE)?.value, token);

  if (action === "end") {
    if (s) await endPickerSession(s.at, s.sid);
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(GP_COOKIE);
    return res;
  }
  if (!s) return bad("Google 로그인이 끝났어요. [Google 포토에서 가져오기]를 다시 눌러 주세요.", 401);
  if (!usesR2()) return bad("여기서는 Google 포토를 쓸 수 없어요.", 501);

  if (action === "import") {
    const items = await pickedItems(s.at, s.sid);
    const all = await db.clip.findMany({ where: { projectId: p.id, status: { notIn: ["removed"] } }, select: { id: true, name: true, kind: true, status: true, upload: true } });
    const known = new Map(all.flatMap((c) => ((c.upload as Partial<Gp> | null)?.gp?.id ? [[(c.upload as Gp).gp.id, c] as const] : [])));
    let order = all.length;
    const made: { id: string; name: string; kind: string }[] = [];
    let skipped = 0;
    for (const it of items) {
      const f = it.mediaFile;
      if (!f?.baseUrl) continue;
      const had = known.get(it.id);
      if (had) {
        if (had.status === "uploading") {
          // not finished before: the new link (Google's links expire), then copied again
          const up = had.upload as Gp;
          await db.clip.update({ where: { id: had.id }, data: { upload: { ...up, gp: { ...up.gp, url: f.baseUrl } } satisfies Gp } });
          made.push({ id: had.id, name: had.name, kind: had.kind });
        }
        continue;
      }
      const video = it.type === "VIDEO" || (f.mimeType ?? "").startsWith("video/");
      // videos come as Google's mp4 copy; photos as the original (jpg · heic · png · webp only)
      const mime = video ? "video/mp4" : clipMime(f.filename ?? "", f.mimeType ?? "");
      if (!mime || (!video && !PHOTO_MIME.includes(mime))) {
        skipped++;
        continue;
      }
      if (order >= CLIP_MAX_FILES) {
        skipped++;
        continue;
      }
      const shot = it.createTime ? Date.parse(it.createTime) : NaN;
      const clip = await db.clip.create({
        data: {
          projectId: p.id,
          key: R2_PREFIX + newKey(p.id, mime),
          name: (f.filename || (video ? "video.mp4" : "photo.jpg")).slice(0, 200),
          mime,
          kind: video ? "video" : "photo",
          order: ++order,
          upload: { gp: { id: it.id, url: f.baseUrl, video }, lastModified: Number.isFinite(shot) ? shot : null } satisfies Gp,
        },
      });
      made.push({ id: clip.id, name: clip.name, kind: clip.kind });
    }
    await logEvent(p.id, "google_photos_picked", { items: items.length, made: made.length, skipped });
    return NextResponse.json({ clips: made, skipped });
  }

  if (action === "copy") {
    const clip = await db.clip.findFirst({ where: { id: String(body.id ?? ""), projectId: p.id } });
    if (!clip) return bad("파일을 찾을 수 없어요.", 404);
    if (clip.status !== "uploading") return NextResponse.json({ ok: true, status: clip.status });
    const up = clip.upload as Partial<Gp> | null;
    if (!up?.gp) return bad("Google 포토 파일이 아니에요.");
    try {
      const r = await fetch(`${up.gp.url}=${up.gp.video ? "dv" : "d"}`, { headers: { Authorization: `Bearer ${s.at}` } });
      if (!r.ok || !r.body) {
        // a video Google is still getting ready gives an error for a while
        if (up.gp.video && (r.status === 404 || r.status >= 500)) return bad("Google 포토가 아직 이 영상을 준비하고 있어요. 잠시 뒤에 다시 가져와 주세요.", 409);
        throw new Error(`download ${r.status}`);
      }
      const len = Number(r.headers.get("content-length"));
      if (len > CLIP_MAX_BYTES) throw new Error("too big");
      const type = (r.headers.get("content-type") ?? "").split(";")[0].toLowerCase();
      const mime = !up.gp.video && PHOTO_MIME.includes(type) ? type : clip.mime;
      const size = await r2PutStream(clip.key, mime, r.body, CLIP_PART_BYTES, CLIP_MAX_BYTES);
      await db.clip.update({ where: { id: clip.id }, data: { status: "uploaded", size: BigInt(size), mime, upload: { lastModified: up.lastModified ?? null, from: "google_photos" } } });
      await logEvent(p.id, "clip_uploaded", { clip: clip.id, kind: clip.kind, mb: Math.round(size / 1e6), from: "google_photos" });
      return NextResponse.json({ ok: true, status: "uploaded" });
    } catch (e) {
      const msg = (e as Error).message ?? "";
      console.error(`[google photos] copy failed project=${p.id} clip=${clip.id} kind=${clip.kind} ${msg.slice(0, 200)}`);
      await db.clip.update({ where: { id: clip.id }, data: { status: "removed", error: `google photos: ${msg.slice(0, 200)}` } });
      return bad(msg === "too big" ? "파일 하나는 4 GB까지예요." : "이 파일은 가져오지 못했어요.", 502);
    }
  }
  return bad("unknown");
}
