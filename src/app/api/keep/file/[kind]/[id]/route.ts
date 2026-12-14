import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentAccount } from "@/lib/customer";
import { canSee, keepList } from "@/lib/keep/access";
import { KEEP, KEPT } from "@/lib/keep/rules";
import { isKeepKey, keepSignedGet } from "@/lib/keep/store";
import { makeKeepPdf } from "@/lib/keep/story";

/**
 * A kept story's recording or PDF for its owner (a family link comes in Task 8). Not allowed or not there: 404, the same
 * for both, so nobody can tell a story exists. Allowed: a 303 to a short-lived storage link (10 minutes).
 * ?dl=1 on a recording makes the browser save it as "<title>-<n>.<ext>".
 */
const notFound = () => new NextResponse("Not found", { status: 404 });
const safeName = (s: string) => s.replace(/[\\/:*?"<>|\r\n]/g, "").trim() || "이야기";

export async function GET(req: Request, ctx: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await ctx.params;
  const account = await currentAccount();
  if (!account) return notFound();
  const download = new URL(req.url).searchParams.get("dl") === "1";

  let key: string;
  let name: string | undefined;
  if (kind === "voice") {
    const t = await db.telling.findUnique({ where: { id }, select: { projectId: true, audioPath: true, project: { select: { service: true } } } });
    if (!t?.audioPath || t.project.service !== KEEP || !isKeepKey(t.audioPath)) return notFound();
    if (!(await canSee({ accountId: account.id }, t.projectId))) return notFound();
    key = t.audioPath;
    if (download) {
      const item = (await keepList(account.id, { forFamily: false })).find((x) => x.id === t.projectId);
      const n = (item?.tellings.findIndex((x) => x.id === id) ?? -1) + 1;
      name = `${safeName(item?.title ?? "이야기")}-${n || 1}.${key.split(".").pop()}`;
    }
  } else if (kind === "pdf") {
    if (!(await canSee({ accountId: account.id }, id))) return notFound();
    const p = await db.project.findUnique({ where: { id }, select: { status: true, keepPdfKey: true } });
    if (p?.status !== KEPT) return notFound();
    // a PDF job that failed after "간직하기" is made here, on the first ask
    key = p.keepPdfKey ?? (await makeKeepPdf(id));
    if (!isKeepKey(key)) return notFound();
    const item = (await keepList(account.id, { forFamily: false })).find((x) => x.id === id);
    name = `${safeName(item?.title ?? "이야기")}.pdf`;
  } else {
    return notFound();
  }

  const signed = await keepSignedGet(key, 10, name);
  // local development gives a relative link (/api/keep/dev/...); R2 gives an absolute one
  return NextResponse.redirect(new URL(signed, req.url), { status: 303, headers: { "Cache-Control": "private, no-store" } });
}
