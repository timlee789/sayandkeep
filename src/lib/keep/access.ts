import { db } from "../db";
import { splitSentences, type Sentence } from "../story";
import { resolveFamily } from "./family";
import { KEEP, KEPT } from "./rules";
import { seriesRoot } from "./series";
import { isKeepKey } from "./store";

/** One story on the shelf. */
export type KeepItem = {
  id: string;
  title: string;
  keptAt: Date | null;
  seconds: number;
  status: string;
  familyHidden: boolean;
  /** 1, 2 or 3: which part of its title */
  part: number;
  /** part 1's id: the parts of one title share it */
  rootId: string;
  tellings: { id: string; mime: string }[];
  paragraphs: string[];
  /** an approved text exists (keepToVideo refuses a part without one) */
  hasText: boolean;
};

/**
 * The account's keep stories, newest first. A story the customer removed (hiddenAt) is never here.
 * forFamily: only kept stories the customer did not hide from the family. Otherwise the owner also sees the one still being told.
 */
export async function keepList(accountId: string, opts: { forFamily: boolean }): Promise<KeepItem[]> {
  const rows = await db.project.findMany({
    where: { accountId, service: KEEP, hiddenAt: null, ...(opts.forFamily ? { status: KEPT, familyHidden: false } : {}) },
    orderBy: [{ keptAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }],
    select: {
      id: true,
      topic: true,
      status: true,
      keptAt: true,
      familyHidden: true,
      keepPart: true,
      keepSeriesId: true,
      tellings: {
        where: { kind: "voice", part: "story", excluded: false, audioPath: { not: null } },
        orderBy: { createdAt: "asc" },
        select: { id: true, audioMime: true, durationSec: true },
      },
      drafts: {
        where: { status: "approved" },
        orderBy: { version: "desc" },
        take: 1,
        select: { title: true, paragraphs: { orderBy: { order: "asc" }, select: { text: true } } },
      },
    },
  });
  return rows.map((p) => {
    const d = p.drafts[0];
    return {
      id: p.id,
      title: d?.title.trim() || p.topic?.trim() || "나의 이야기",
      keptAt: p.keptAt,
      seconds: p.tellings.reduce((n, t) => n + (t.durationSec ?? 0), 0),
      status: p.status,
      familyHidden: p.familyHidden,
      part: p.keepPart ?? 1,
      rootId: seriesRoot(p),
      tellings: p.tellings.map((t) => ({ id: t.id, mime: t.audioMime ?? "audio/webm" })),
      paragraphs: d?.paragraphs.map((x) => x.text) ?? [],
      hasText: !!d,
    };
  });
}

/** One title on the shelf: its parts (1편, 2편, 3편) that keepList shows, part 1 first. */
export type KeepTitle = { rootId: string; title: string; parts: KeepItem[] };

/**
 * keepList grouped by title: parts ascending; titles ordered by their newest part's keptAt, the one being told first
 * (keepList's order, a title placed where its first part appears). The title is that of its first part shown
 * (renameKeep gives all parts the same one).
 */
export async function keepTitles(accountId: string, opts: { forFamily: boolean }): Promise<KeepTitle[]> {
  const byRoot = new Map<string, KeepItem[]>();
  for (const x of await keepList(accountId, opts)) {
    const parts = byRoot.get(x.rootId);
    if (parts) parts.push(x);
    else byRoot.set(x.rootId, [x]);
  }
  return [...byRoot.entries()].map(([rootId, parts]) => {
    parts.sort((a, b) => a.part - b.part);
    return { rootId, title: parts[0].title, parts };
  });
}

/**
 * May this person open this keep story's files?
 * The owner: a story of theirs that is not removed.
 * A family code: exactly the stories keepList(…, { forFamily: true }) shows — the link not revoked, the story of that link's
 * account, kept, not hidden from the family, not removed.
 */
export async function canSee(who: { accountId: string } | { familyCode: string }, projectId: string): Promise<boolean> {
  if ("familyCode" in who) {
    const fam = await resolveFamily(who.familyCode);
    if (!fam) return false;
    const p = await db.project.findFirst({ where: { id: projectId, accountId: fam.accountId, service: KEEP, status: KEPT, familyHidden: false, hiddenAt: null }, select: { id: true } });
    return Boolean(p);
  }
  const p = await db.project.findFirst({ where: { id: projectId, accountId: who.accountId, service: KEEP, hiddenAt: null }, select: { id: true } });
  return Boolean(p);
}

const norm = (x: string) => x.replace(/\s+/g, " ").trim();

/**
 * The owner fixes the words of a kept story: a new approved Draft version (kind own, made by the customer), the old one superseded.
 * Empty or unchanged text changes nothing. keptAt does not change. Returns true when a new version was made (the caller remakes the PDF).
 */
export async function keepEditText(projectId: string, text: string): Promise<boolean> {
  const project = await db.project.findUnique({ where: { id: projectId }, select: { service: true, status: true } });
  if (project?.service !== KEEP || project.status !== KEPT) return false;
  const t = text.replace(/\r/g, "").trim().slice(0, 20000);
  if (!t) return false;
  const cur = await db.draft.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } });
  if (!cur || norm(t) === norm(cur.paragraphs.map((p) => p.text).join(" "))) return false;
  // paragraphs are kept apart by an empty line, as in saveCustomerEdit
  const paras: Sentence[][] = t
    .split(/\n\s*\n/)
    .map((p) => splitSentences(p.replace(/\s*\n\s*/g, " ")).map((s) => ({ s })))
    .filter((p) => p.length);
  if (!paras.length) return false;
  const last = await db.draft.findFirst({ where: { projectId }, orderBy: { version: "desc" }, select: { version: true } });
  const now = new Date();
  await db.$transaction([
    db.project.update({ where: { id: projectId, erasedAt: null }, data: { status: KEPT } }), // erased meanwhile: no new words
    db.draft.updateMany({ where: { projectId, status: "approved" }, data: { status: "superseded" } }),
    db.draft.create({
      data: {
        projectId,
        version: (last?.version ?? cur.version) + 1,
        status: "approved",
        kind: "own",
        title: cur.title,
        createdBy: "customer",
        approvedAt: now,
        checks: [{ name: "고객이 직접 고침", ok: true, detail: "" }],
        paragraphs: {
          create: paras.map((sent, order) => ({ order, heading: "", text: sent.map((x) => x.s).join(" "), sentences: sent, sources: [], showingIds: [], changed: false })),
        },
      },
    }),
  ]);
  return true;
}

/**
 * The storage key of a recording the shelf may hand out, or null (the route then answers 404, the same as for a missing one).
 * Mirrors keepList: a voice recording of the story part, not left out, of a keep story, with a keep key.
 */
export function playableVoiceKey(t: { kind: string; part: string; excluded: boolean; audioPath: string | null; project: { service: string | null } } | null): string | null {
  if (!t || t.kind !== "voice" || t.part !== "story" || t.excluded || t.project.service !== KEEP || !t.audioPath) return null;
  return isKeepKey(t.audioPath) ? t.audioPath : null;
}

/** The PDF key is missing, or was made from another text version than the latest approved one (an earlier remake failed). */
export function pdfIsStale(key: string | null, latestApprovedVersion: number | null): boolean {
  if (!key) return true;
  if (latestApprovedVersion === null) return false;
  const m = /\/story-v(\d+)\.pdf$/.exec(key);
  return !m || Number(m[1]) !== latestApprovedVersion;
}
