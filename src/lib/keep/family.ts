import { db } from "../db";
import { newToken } from "../tokens";
import { KEEP } from "./rules";

/** The site's absolute address (the same expression as notify.ts and stripe.ts, which are not changed on this branch). */
export const keepSite = () => (process.env.SITE_URL ?? "https://sayandkeep.com").replace(/\/$/, "");

/** The family page address for a code. */
export const familyUrl = (code: string) => `${keepSite()}/f/${code}`;

const real = (n?: string | null) => (n && n.trim() && n.trim() !== "고객" ? n.trim() : null);

/** The newest link that is not revoked, or null. */
async function current(accountId: string): Promise<string | null> {
  const l = await db.familyLink.findFirst({ where: { accountId, revokedAt: null }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { code: true } });
  return l?.code ?? null;
}

async function create(accountId: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await db.familyLink.create({ data: { accountId, code: newToken() } });
      return;
    } catch (e) {
      // a unique-violation on the code (practically never): try another code
      if (i < 2 && (e as { code?: string }).code === "P2002") continue;
      throw e;
    }
  }
}

/**
 * The account's family code: the newest one that is not revoked, made the first time. Safe to call on every render.
 * Two first renders at once may both make a link; both work, and the newest is the one every later call returns.
 */
export async function familyLinkFor(accountId: string): Promise<string> {
  const have = await current(accountId);
  if (have) return have;
  await create(accountId);
  const now = await current(accountId);
  if (!now) throw new Error("가족 링크를 만들지 못했어요.");
  return now;
}

/** [링크 새로 만들기]: every old link stops working, and a new code is made. */
export async function renewFamilyLink(accountId: string): Promise<string> {
  await db.familyLink.updateMany({ where: { accountId, revokedAt: null }, data: { revokedAt: new Date() } });
  await create(accountId);
  const now = await current(accountId);
  if (!now) throw new Error("가족 링크를 만들지 못했어요.");
  return now;
}

/** The account behind a code that is not revoked, and the owner's name ("" when there is none), or null. */
export async function resolveFamily(code: string): Promise<{ accountId: string; owner: string } | null> {
  if (!code || code.length > 200) return null;
  const l = await db.familyLink.findFirst({ where: { code, revokedAt: null }, select: { accountId: true, account: { select: { name: true } } } });
  if (!l) return null;
  const subject = await db.participant.findFirst({ where: { role: "subject", project: { accountId: l.accountId, service: KEEP } }, orderBy: { createdAt: "asc" }, select: { name: true } });
  return { accountId: l.accountId, owner: real(subject?.name) ?? real(l.account.name) ?? "" };
}
