import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentAccount } from "@/lib/customer";
import { resolveFamily } from "@/lib/keep/family";
import { keepList } from "@/lib/keep/access";
import { KEEP, KEPT } from "@/lib/keep/rules";
import { makeBookPdf } from "@/lib/keep/pdf";

/** All of the owner's kept stories as one book (PDF), oldest first. Made on the spot, not stored. With ?f=<code>: the family's view (only the stories not hidden from the family); the login cookie is not looked at. */
export async function GET(req: Request) {
  const familyCode = new URL(req.url).searchParams.get("f");
  const fam = familyCode === null ? null : await resolveFamily(familyCode);
  const account = familyCode === null ? await currentAccount() : null;
  const accountId = fam?.accountId ?? account?.id;
  if (!accountId) return new NextResponse("Not found", { status: 404 });
  const items = (await keepList(accountId, { forFamily: familyCode !== null }))
    .filter((x) => x.status === KEPT && x.paragraphs.length)
    .sort((a, b) => +(a.keptAt ?? 0) - +(b.keptAt ?? 0));
  if (!items.length) return new NextResponse("Not found", { status: 404 });
  const real = (n?: string | null) => (n && n.trim() && n.trim() !== "고객" ? n.trim() : null);
  const subject = fam ? null : await db.participant.findFirst({ where: { role: "subject", project: { accountId, service: KEEP } }, orderBy: { createdAt: "asc" }, select: { name: true } });
  const owner = fam ? fam.owner || "가족" : (real(subject?.name) ?? real(account?.name) ?? "나");
  const bytes = await makeBookPdf({
    owner,
    stories: items.map((x) => ({ owner, title: x.title, keptAt: x.keptAt ?? new Date(), seconds: x.seconds, paragraphs: x.paragraphs })),
  });
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${owner}님의 이야기`)}.pdf`,
      "Cache-Control": "private, no-store",
    },
  });
}
