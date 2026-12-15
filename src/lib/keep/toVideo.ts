import { randomUUID } from "node:crypto";
import type { DbClient } from "../customer";
import { db } from "../db";
import { codeTaken, createStory, emptyDraft, linkFor, lockKeepVideos, openDraft } from "../customer";
import { logEvent } from "../flow";
import { aiLimits, MAX_SCRIPT_SEC, MAX_SEC, MIN_SCRIPT_SEC } from "../price";
import { loadFile, removeFile, saveFile } from "../storage";
import { readSeconds, storySeconds } from "../story";
import { KEEP, KEEP_STORY_MAX_SEC, KEEP_TEXT_MAX_SEC, KEPT, real } from "./rules";

/**
 * 이야기 저장하기 → 영상 (설계 DESIGN-이야기저장하기-영상연결-v1 4·6·8-1): a kept part is copied into a new video story
 * that starts at the 7-step `look_confirm` screen, NOT paid (payment comes at the existing 마지막 확인). From there the
 * video code runs as for any story. The kept part itself is only read, never changed.
 */

/** 이야기 그림 영상 (story) or 내가 말하는 영상 (talk). */
export type VideoChoice = "story" | "talk";

const NOT_FOUND = "이 이야기를 찾을 수 없어요.";
const TOO_LONG = "10분이 넘는 이야기는 영상으로 만들 수 없어요.";
const SHORTEN = "글을 조금 줄여 주세요.";
const NEED_GENDER = "말씀하신 분을 골라 주세요.";

/** A part longer than this (recordings in total) cannot become a video (old kept stories made before the 10-minute part). */
const tooLong = (sec: number) => sec > KEEP_STORY_MAX_SEC + 15;
/** Its text read aloud: KEEP_TEXT_MAX_SEC, the limit approveText keeps for a copy (a fast speaker's text may read past 10 minutes). */
const textTooLong = (sec: number) => sec > KEEP_TEXT_MAX_SEC;

/** The kept part's latest approved text. */
const keptText = (keptId: string) =>
  db.draft.findFirst({ where: { projectId: keptId, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } });
const textSeconds = (d: { paragraphs: { text: string }[] }) => readSeconds(d.paragraphs.map((p) => p.text).join(" "));

/** Short enough for a video: its recordings in total and its text (pick.ts asks it for a whole shelf at once). */
export const fitsVideo = (recordedSec: number, paragraphs: string[]): boolean => !tooLong(recordedSec) && !textTooLong(readSeconds(paragraphs.join(" ")));

/** The account's kept part (not removed), or null. */
const keptOf = (accountId: string, keptId: string, client: DbClient = db) =>
  client.project.findFirst({ where: { id: keptId, accountId, service: KEEP, hiddenAt: null, erasedAt: null }, select: { id: true, status: true, topic: true } });

/** Video copies of a kept part that were not canceled, taken off 내 영상 or put aside (stoppedAt), oldest first. */
const copiesOf = (keptId: string) =>
  db.project.findMany({ where: { keepFromId: keptId, canceledAt: null, hiddenAt: null, stoppedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, service: true, paidAt: true, status: true } });

/** What [지우기] does to the videos made from a part: the unpaid ones go with it (erase.ts), the paid ones stay. */
export async function videosMadeFrom(accountId: string, keptId: string): Promise<{ unpaid: boolean; paid: boolean }> {
  const all = await db.project.findMany({ where: { keepFromId: keptId, accountId, erasedAt: null }, select: { paidAt: true, hiddenAt: true, canceledAt: true } });
  return {
    unpaid: all.some((v) => !v.paidAt && !v.hiddenAt),
    paid: all.some((v) => v.paidAt && !v.hiddenAt && !v.canceledAt),
  };
}

/** What the kept screen shows under a part: the videos made from it, or why none can be made. */
export async function keepVideoState(
  accountId: string,
  keptId: string,
): Promise<{ ok: true; videos: { id: string; service: string; paid: boolean; delivered: boolean }[] } | { ok: false; reason: "long" | "not_kept" | "missing" }> {
  const kept = await keptOf(accountId, keptId);
  if (!kept) return { ok: false, reason: "missing" };
  if (kept.status !== KEPT) return { ok: false, reason: "not_kept" };
  const [recorded, text] = await Promise.all([storySeconds(keptId), keptText(keptId)]);
  if (!fitsVideo(recorded, text?.paragraphs.map((p) => p.text) ?? [])) return { ok: false, reason: "long" };
  // keepToVideo refuses a part without an approved text: do not offer a button that fails
  if (!text) return { ok: false, reason: "missing" };
  const videos = (await copiesOf(keptId)).map((v) => ({ id: v.id, service: v.service ?? "", paid: v.paidAt !== null, delivered: v.status === "delivered" }));
  return { ok: true, videos };
}

/** Files of a copy that was not made. */
const drop = (keys: string[]) => Promise.all(keys.map((k) => removeFile(k).catch(() => {})));

/** Where the copy would go changed while its recordings were being copied (another tap, a story opened): copy again. */
class Moved extends Error {}

/**
 * [이야기 그림 영상으로] / [내가 말하는 영상으로] under a kept part.
 * - An unpaid copy of the same part and service already there (a second tap): its link — unless the kept text was
 *   fixed after that copy was made (keepEditText). Then the old copy is put aside (stoppedAt, as for any unpaid story the
 *   customer sets aside: it stays in 내 영상 as 쉬는 이야기, nothing is deleted) and a fresh copy is made from the new
 *   text, so the price at 마지막 확인 comes from the text the customer has now.
 * - Another unpaid story still being written (not empty): { busy } — the customer finishes or puts it aside first.
 *   An empty one (a service picked, nothing in it) becomes the copy, as in startDraft.
 * - Otherwise a new story: the recordings copied through saveFile (video storage; keep files stay as they are),
 *   the approved text as its approved version 1, paragraph sources pointing at the copied recordings.
 * Every row is written in one transaction under a lock per account (the erase takes the same one), so two taps make one
 * copy, a part being erased gets none, and a failure leaves no half-made story. The recordings are copied before it, so
 * the lock and the new story code are held only briefly; a copy that is then refused takes its files away again.
 * Never sets paidAt. load: for tests.
 */
export async function keepToVideo(
  accountId: string,
  keptId: string,
  service: VideoChoice,
  gender: "m" | "f" | null,
  load: (key: string) => Promise<Buffer> = loadFile,
): Promise<{ link: string } | { error: string } | { busy: true }> {
  const kept = await keptOf(accountId, keptId);
  if (!kept || kept.status !== KEPT) return { error: NOT_FOUND };
  if (service !== "story" && service !== "talk") return { error: NOT_FOUND };
  if (tooLong(await storySeconds(keptId))) return { error: TOO_LONG };
  if (service === "story" && gender !== "m" && gender !== "f") return { error: NEED_GENDER };

  const [draft, tellings, keptSubject] = await Promise.all([
    keptText(keptId),
    // design 8-1: only the story itself (the topic part and recordings left out stay behind)
    db.telling.findMany({ where: { projectId: keptId, part: "story", excluded: false }, orderBy: { createdAt: "asc" } }),
    db.participant.findFirst({ where: { projectId: keptId, role: "subject" }, orderBy: { createdAt: "asc" }, select: { name: true } }),
  ]);
  if (!draft) return { error: NOT_FOUND };

  // the same fit approveText gives a copy (length capped at 10 minutes)
  const sec = textSeconds(draft);
  if (textTooLong(sec)) return { error: SHORTEN };
  // 처음 녹음 그대로 is the default when it can be used (ownVoiceAllowed on the copy), as doneTelling does for a voice-told story
  const ownVoice = draft.createdBy !== "customer" && tellings.some((t) => t.kind === "voice" && t.audioPath);
  const { LAYOUT_C } = await import("../talking");
  const fields = {
    service,
    videoKind: service === "story" ? ("pictures" as const) : ("talking" as const),
    steps7: true,
    look: "anime",
    layoutC: LAYOUT_C,
    topic: draft.title.trim() || kept.topic?.trim() || "나의 이야기",
    tellerGender: service === "story" ? gender : null,
    textMode: "own",
    stage: 6,
    status: "look_confirm",
    keepFromId: keptId,
    narrationVoice: ownVoice ? "self_original" : null,
    targetSec: Math.min(MAX_SCRIPT_SEC, Math.max(MIN_SCRIPT_SEC, sec)),
    ...aiLimits(Math.min(MAX_SEC, sec)),
  };

  type Out = { id: string; made: boolean } | { busy: true } | { error: string };
  /**
   * The copy of this part already there (stale: the kept text was fixed after it, so it is put aside and does not count
   * as open), or another story still being written (busy), or the empty one that becomes the copy (reuse).
   */
  const look = async (client: DbClient) => {
    const same = await client.project.findFirst({
      where: { keepFromId: keptId, service, paidAt: null, canceledAt: null, hiddenAt: null },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true },
    });
    const fixedAt = draft.approvedAt ?? draft.createdAt;
    if (same && fixedAt <= same.createdAt) return { done: { id: same.id, made: false } as Out, stale: null, reuse: null };
    const open = await openDraft(accountId, client, same?.id, "story");
    const reuse = open && (await emptyDraft(open.id, client)) ? open.id : null;
    return { done: open && !reuse ? ({ busy: true } as Out) : null, stale: same?.id ?? null, reuse };
  };
  const copy = async (): Promise<Out> => {
    const before = await look(db);
    if (before.done && !before.stale) return before.done; // nothing to write
    const id = before.reuse ?? `c${randomUUID().replace(/-/g, "")}`;
    const saved = new Map<string, string>(); // telling → its copied recording
    try {
      for (const t of tellings) if (t.audioPath) saved.set(t.id, await saveFile(id, t.audioMime ?? "audio/webm", await load(t.audioPath)));
      const out = await db.$transaction(
        async (tx): Promise<Out> => {
          // two taps (or two tabs) of one account wait for each other here; released when the transaction ends
          await lockKeepVideos(accountId, tx);
          const still = await keptOf(accountId, keptId, tx);
          if (!still || still.status !== KEPT) return { error: NOT_FOUND }; // erased meanwhile
          const now = await look(tx);
          if (now.stale) await tx.project.updateMany({ where: { id: now.stale, paidAt: null, stoppedAt: null }, data: { stoppedAt: new Date() } });
          if (now.done) return now.done;
          if (now.reuse !== before.reuse) throw new Moved();
          const project = now.reuse
            ? await tx.project.update({ where: { id }, data: { ...fields, voicePick: null } })
            : await createStory(accountId, { ...fields, id }, tx);
          const subject = await tx.participant.findFirstOrThrow({ where: { projectId: project.id, role: "subject" }, orderBy: { createdAt: "asc" } });
          const name = real(keptSubject?.name);
          if (name && !real(subject.name)) await tx.participant.update({ where: { id: subject.id }, data: { name } });
          // recordings: the files copied above, new Tellings with the same words and timings
          const idOf = new Map<string, string>();
          for (const t of tellings) {
            const audioPath = saved.get(t.id) ?? null;
            const c = await tx.telling.create({
              data: {
                projectId: project.id, participantId: subject.id, kind: t.kind, text: t.text, audioPath, audioMime: t.audioMime, durationSec: t.durationSec,
                transcribed: t.transcribed, sttProvider: t.sttProvider, excluded: t.excluded, part: t.part, words: t.words ?? undefined, createdAt: t.createdAt,
              },
            });
            idOf.set(t.id, c.id);
          }
          await tx.draft.create({
            data: {
              projectId: project.id, version: 1, status: "approved", kind: draft.kind, title: draft.title, aiNote: draft.aiNote, createdBy: draft.createdBy,
              checks: draft.checks ?? [], approvedAt: new Date(),
              paragraphs: {
                create: draft.paragraphs.map((x, order) => ({
                  order, heading: x.heading, text: x.text, sentences: x.sentences ?? undefined, showingIds: [], changed: false,
                  sources: (Array.isArray(x.sources) ? x.sources : []).flatMap((id) => (typeof id === "string" && idOf.has(id) ? [idOf.get(id)!] : [])),
                })),
              },
            },
          });
          return { id: project.id, made: true };
        },
        { maxWait: 30_000, timeout: 60_000 },
      );
      if (!("made" in out && out.made)) await drop([...saved.values()]);
      return out;
    } catch (e) {
      // the transaction left nothing behind; the copied files go too (video storage only — keep files are never touched)
      await drop([...saved.values()]);
      // a recording that is gone because the part was erased meanwhile is no error
      if (!(await keptOf(accountId, keptId))) return { error: NOT_FOUND };
      throw e;
    }
  };
  let out: Out;
  for (let tries = 1; ; tries++) {
    try {
      out = await copy();
      break;
    } catch (e) {
      if (tries >= 5 || !(e instanceof Moved || codeTaken(e))) throw e; // the story code was taken by another new story: again
    }
  }
  if ("error" in out || "busy" in out) return out;
  if (out.made) {
    await logEvent(out.id, "video_from_keep", { from: keptId, service });
    await logEvent(keptId, "keep_to_video", { to: out.id, service });
  }
  return { link: await linkFor(accountId, out.id) };
}

/**
 * 처음 녹음 그대로 for a video copy: only when the text is still the one heard from the recordings (not fixed by the
 * customer on the shelf) and there is a recording. reader.ts asks this only for copies (keepFromId).
 */
export async function ownVoiceAllowed(projectId: string): Promise<boolean> {
  const d = await db.draft.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, select: { createdBy: true } });
  if (!d || d.createdBy === "customer") return false;
  return (await db.telling.count({ where: { projectId, kind: "voice", audioPath: { not: null } } })) > 0;
}
