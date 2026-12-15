import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentAccount } from "@/lib/customer";
import { canSee, keepList, pdfIsStale, playableVoiceKey } from "@/lib/keep/access";
import { resolveFamily } from "@/lib/keep/family";
import { KEPT } from "@/lib/keep/rules";
import { isKeepKey, keepSignedGet } from "@/lib/keep/store";
import { makeKeepPdf } from "@/lib/keep/story";

/**
 * A kept story's recording or PDF for its owner, or for a family link (?f=<code>: then only the family's view counts, the login cookie is not looked at). Not allowed or not there: 404, the same
 * for both, so nobody can tell a story exists. Allowed: a 303 to a short-lived storage link (60 minutes for a recording, 10 for a PDF).
 * ?dl=1 on a recording makes the browser save it as "<title>-<n>.<ext>".
 */
const notFound = () => new NextResponse("Not found", { status: 404 });
const safeName = (s: string) => s.replace(/[\\/:*?"<>|\r\n]/g, "").trim() || "이야기";

export async function GET(req: Request, ctx: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const familyCode = sp.get("f");
  const fam = familyCode === null ? null : await resolveFamily(familyCode);
  const account = familyCode === null ? await currentAccount() : null;
  const who: { accountId: string } | { familyCode: string } | null = familyCode !== null ? (fam ? { familyCode } : null) : account ? { accountId: account.id } : null;
  if (!who) return notFound();
  const accountId = fam?.accountId ?? account!.id;
  const forFamily = familyCode !== null;
  const download = sp.get("dl") === "1";

  let key: string;
  let name: string | undefined;
  if (kind === "voice") {
    const t = await db.telling.findUnique({ where: { id }, select: { projectId: true, kind: true, part: true, excluded: true, audioPath: true, project: { select: { service: true } } } });
    const voiceKey = playableVoiceKey(t);
    if (!t || !voiceKey) return notFound();
    if (!(await canSee(who, t.projectId))) return notFound();
    key = voiceKey;
    if (download) {
      const item = (await keepList(accountId, { forFamily })).find((x) => x.id === t.projectId);
      const n = (item?.tellings.findIndex((x) => x.id === id) ?? -1) + 1;
      name = `${safeName(item?.title ?? "이야기")}-${n || 1}.${key.split(".").pop()}`;
    }
  } else if (kind === "pdf") {
    if (!(await canSee(who, id))) return notFound();
    const p = await db.project.findUnique({ where: { id }, select: { status: true, keepPdfKey: true } });
    if (p?.status !== KEPT) return notFound();
    // a PDF job that failed after "간직하기" is made here, on the first ask
    // (also when the key is from an older text version: a remake after an edit may have failed)
    const latest = await db.draft.findFirst({ where: { projectId: id, status: "approved" }, orderBy: { version: "desc" }, select: { version: true } });
    key = p.keepPdfKey && !pdfIsStale(p.keepPdfKey, latest?.version ?? null) ? p.keepPdfKey : await makeKeepPdf(id);
    if (!isKeepKey(key)) return notFound();
    const item = (await keepList(accountId, { forFamily })).find((x) => x.id === id);
    name = `${safeName(item?.title ?? "이야기")}.pdf`;
  } else {
    return notFound();
  }

  // a recording is played for a long while (one piece can be 15 minutes) and later range requests use this link: 60 minutes, as /api/file. A PDF or the book is downloaded at once: 10 minutes.
  const signed = await keepSignedGet(key, kind === "voice" ? 60 : 10, name);
  // local development gives a relative link (/api/keep/dev/...); R2 gives an absolute one
  return NextResponse.redirect(new URL(signed, req.url), { status: 303, headers: { "Cache-Control": "private, no-store" } });
}
