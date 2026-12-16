import type { Prisma } from "@/generated/prisma/client";

/** Service name stored in Project.service for 말씀만 하세요. */
export const KEEP = "keep";
/** Its name on customer screens (Tim 2026-12-14: "이야기 저장하기"; 설계 이름은 "말씀만 하세요"). */
export const KEEP_NAME = "이야기 저장하기";
/** Project.status once the customer pressed 간직하기. */
export const KEPT = "kept";
/** All recordings of one part (편) together: 10 minutes. */
export const KEEP_STORY_MAX_SEC = 600;
/**
 * The most a kept part's text may read as a video (5 syllables a second). The recordings are held to 10 minutes, but a
 * fast speaker's text can read longer; the price stops at 10 minutes anyway (MAX_SCRIPT_SEC), so such a part is still
 * made and priced as 10 minutes. Only a text past this refuses.
 */
export const KEEP_TEXT_MAX_SEC = 900;
/** One recording: 10 minutes (keeps it under the 25 MB transcription limit). */
export const KEEP_TAKE_MAX_SEC = 600;
/** Parts (편) of one title. */
export const KEEP_MAX_PARTS = 3;

/** Stories a customer may start per calendar month (America/New_York), deleted ones included. */
export function keepMonthlyLimit(): number {
  const n = Number(process.env.KEEP_MONTHLY_STORIES);
  return Number.isInteger(n) && n > 0 ? n : 10;
}

/** KEEP_OPEN=all shows the fourth card to everyone; otherwise only phones that opened ?keep=on. */
export const keepOpenForAll = () => process.env.KEEP_OPEN === "all";

const NY = "America/New_York";

/** Offset (ms) of New York from UTC at the given instant: negative, e.g. -5h in winter. */
function nyOffsetMs(at: Date): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: NY, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** The UTC instant of 00:00 on the 1st of the calendar month (New York time) that contains `now`. */
export function monthStartNY(now: Date): Date {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: NY, year: "numeric", month: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]));
  const wallUtc = Date.UTC(+p.year, +p.month - 1, 1);
  // The offset at the start of the month can differ from the offset "now" (DST), so settle it in two passes.
  let t = wallUtc - nyOffsetMs(new Date(wallUtc));
  t = wallUtc - nyOffsetMs(new Date(t));
  return new Date(t);
}

/** The day a story was kept, as the customer reads it: "12월 14일" (New York). */
export function showDay(d: Date): string {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: NY, month: "numeric", day: "numeric" }).formatToParts(d);
  return `${p.find((x) => x.type === "month")?.value}월 ${p.find((x) => x.type === "day")?.value}일`;
}

/** Under a kept story's title: "12월 14일 · 2분" (the length alone when the day is not known). */
export const keptMeta = (x: { keptAt: Date | null; seconds: number }): string => `${x.keptAt ? `${showDay(x.keptAt)} · ` : ""}${Math.max(1, Math.round(x.seconds / 60))}분`;

/** Where-fragment that leaves keep stories out. A bare `not: "keep"` would also drop rows whose service is NULL. */
export const notKeep: Prisma.ProjectWhereInput = { OR: [{ service: null }, { service: { not: KEEP } }] };

/**
 * A story begun ([시작하기], [만들기]) with nothing recorded in it, or every recording taken back. It is not "하던 이야기"
 * (Tim 2026-12-16): no screen offers to go on with it, and the next new story uses it again.
 */
export const emptyKeep: Prisma.ProjectWhereInput = { status: "telling", tellings: { none: { part: "story", excluded: false } } };

/** A real name, or null: empty and the placeholder "고객" (what a phone login gets) count as none. */
export const real = (n?: string | null): string | null => (n && n.trim() && n.trim() !== "고객" ? n.trim() : null);

/** The book's title (and file name): "<이름>님의 이야기", or without a name "간직한 이야기" (owner) / "가족의 이야기" (family link). Never "나님". */
export const bookTitle = (owner: string | null | undefined, forFamily: boolean): string => {
  const name = real(owner);
  return name ? `${name}님의 이야기` : forFamily ? "가족의 이야기" : "간직한 이야기";
};

/**
 * Does a login that follows [시작하기] on the fourth card go to a keep story? Last choice wins:
 * only when no video service was picked (CHOICE cookie) and it is not an "이어서 하기" login (back).
 */
export const keepWins = (x: { keep: boolean; choice: boolean; back: boolean }): boolean => x.keep && !x.choice && !x.back;
