import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentAccount } from "@/lib/customer";
import { resolveFamily } from "@/lib/keep/family";
import { keepTitles, type KeepItem } from "@/lib/keep/access";
import { KEEP, KEPT, bookTitle, real } from "@/lib/keep/rules";

const first = (parts: KeepItem[]) => Math.min(...parts.map((x) => +(x.keptAt ?? 0)));

/** All of the owner's kept stories as one book (PDF), oldest title first, its parts in order ("{title} (n편)" when it has more than one). Made on the spot, not stored. With ?f=<code>: the family's view (only the stories not hidden from the family); the login cookie is not looked at. */
export async function GET(req: Request) {
  const familyCode = new URL(req.url).searchParams.get("f");
  const fam = familyCode === null ? null : await resolveFamily(familyCode);
  const account = familyCode === null ? await currentAccount() : null;
  const accountId = fam?.accountId ?? account?.id;
  if (!accountId) return new NextResponse("Not found", { status: 404 });
  // titles oldest first (by their first kept part), the parts of a title in order
  const titles = (await keepTitles(accountId, { forFamily: familyCode !== null }))
    .map((t) => ({ ...t, parts: t.parts.filter((x) => x.status === KEPT && x.paragraphs.length) }))
    .filter((t) => t.parts.length)
    .sort((a, b) => first(a.parts) - first(b.parts));
  const items = titles.flatMap((t) => t.parts.map((x) => ({ ...x, title: t.parts.length > 1 ? `${x.title} (${x.part}편)` : x.title })));
  if (!items.length) return new NextResponse("Not found", { status: 404 });
  const subject = fam ? null : await db.participant.findFirst({ where: { role: "subject", project: { accountId, service: KEEP } }, orderBy: { createdAt: "asc" }, select: { name: true } });
  const owner = fam ? fam.owner : (real(subject?.name) ?? real(account?.name) ?? "");
  // loaded here: pdf-lib and the font code are only needed for this route
  const { makeBookPdf } = await import("@/lib/keep/pdf");
  const bytes = await makeBookPdf({
    owner,
    family: !!fam,
    titles: titles.length,
    stories: items.map((x) => ({ owner, title: x.title, keptAt: x.keptAt ?? new Date(), seconds: x.seconds, paragraphs: x.paragraphs })),
  });
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(bookTitle(owner, !!fam))}.pdf`,
      "Cache-Control": "private, no-store",
    },
  });
}
