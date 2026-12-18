import type { VideoKind } from "./price";
import { KEEP, KEEP_NAME } from "./keep/rules";

/**
 * Tim 2026-12-11: three services on the main page; the narrator is an option inside, not a service of its own.
 *   1 이야기 그림      — 내 목소리 (성우 선택 가능)
 *   2 말하는 내 모습   — 내 목소리만. My face talks over a mood picture; my photos come in full screen now and then
 *                      (B-roll, screen C: broll.ts). No narrator: a narrator's voice in my mouth would mislead.
 *   3 영상·사진 편집   — 내 목소리 (성우 선택 가능, 목소리 없이도)
 * Every service: a base price up to 3 minutes, then a price per minute; a few fixes free, then a price per fix.
 * The voice does not change the price.
 * Tim 2026-12-12: one price for all three — up to 3 minutes $25, then $2 a minute; fixes: 2 free, then $1 each.
 * DRAFT prices (Tim to decide). Each number changes without code: PRICE_<ID>_BASE / _PER_MIN / _FIX (cents), FREE_FIXES_<ID>.
 */

export type ServiceId = "story" | "talk" | "clips";
export type Voice = "own" | "narrator";

/** An icon chip on the card: the name of an Icon (components/v9/Icons) and two or three words. */
export type Chip = { icon: string; label: string };

export type Service = {
  id: ServiceId;
  name: string;
  line: string; // a few words
  makeup: string; // Tim 2026-12-13: what the video is made of, under the name on the first page
  brings: Chip[]; // what the customer brings
  gets: Chip[]; // what is on the screen
  narrator: boolean; // the narrator option is offered
  kind: VideoKind; // the making flow it starts
  sample: { img: string; video: string } | null;
  base: number; // cents, up to 3 minutes
  perMin: number; // cents, each minute after 3
  freeFixes: number;
  fixCents: number;
};

const env = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
};

const row = (s: Omit<Service, "base" | "perMin" | "freeFixes" | "fixCents">, d: [number, number, number, number]): Service => {
  const k = s.id.toUpperCase();
  return { ...s, base: env(`PRICE_${k}_BASE`, d[0]), perMin: env(`PRICE_${k}_PER_MIN`, d[1]), freeFixes: env(`FREE_FIXES_${k}`, d[2]), fixCents: env(`PRICE_${k}_FIX`, d[3]) };
};

export const SERVICES: Service[] = [
  row(
    {
      id: "story",
      name: "이야기 그림 영상",
      line: "내 이야기를 그림으로",
      makeup: "이야기를 그림으로 그려 영상으로 만들어요", // 시니어 UI 3단계 (검토 U10): one sentence, no "+" sums
      brings: [{ icon: "mic", label: "내 이야기" }], // Tim 2026-12-13: no "사진 1장 (없어도 돼요)" on the first page
      gets: [{ icon: "brush", label: "장면 그림" }, { icon: "pen", label: "자막" }],
      narrator: true,
      kind: "pictures",
      sample: { img: "/samples/story-v2.jpg", video: "/samples/story-v2.mp4" },
    },
    [2500, 200, 2, 100],
  ),
  row(
    {
      id: "talk",
      name: "내가 말하는 영상",
      line: "내가 직접 이야기해요",
      makeup: "내 사진 한 장으로, 영상 속 내가 이야기해요",
      brings: [{ icon: "mic", label: "내 이야기" }, { icon: "person", label: "얼굴 정면 사진 1장" }, { icon: "photo", label: "넣고 싶은 사진들" }],
      gets: [{ icon: "person", label: "말하는 나" }, { icon: "photo", label: "사진 장면" }, { icon: "brush", label: "분위기 배경" }],
      narrator: false,
      kind: "talking",
      sample: { img: "/samples/talk-v2.jpg", video: "/samples/talk-v2.mp4" },
    },
    [2500, 200, 2, 100],
  ),
  row(
    {
      id: "clips",
      name: "영상·사진 편집",
      line: "찍어 둔 것을 한 편으로",
      makeup: "찍어 둔 영상과 사진을 한 편으로 이어요",
      brings: [{ icon: "film", label: "찍어 둔 영상" }, { icon: "photo", label: "사진" }],
      gets: [{ icon: "scissors", label: "좋은 장면만" }, { icon: "play", label: "배경 음악" }],
      narrator: true,
      kind: "clips",
      sample: null,
    },
    [2500, 200, 2, 100],
  ),
];

/**
 * Tim 2026-12-11: the sample in the card's popup is a YouTube video. Set SAMPLE_YOUTUBE_STORY / _TALK / _CLIPS to its
 * link (or its id) — no code needed; until then the popup plays our own mp4 (sample.video), if there is one.
 */
export function sampleYoutube(id: ServiceId): string | null {
  const raw = process.env[`SAMPLE_YOUTUBE_${id.toUpperCase()}`]?.trim();
  if (!raw) return null;
  const m = raw.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/);
  if (m) return m[1];
  return /^[\w-]{11}$/.test(raw) ? raw : null;
}

export const serviceOf = (x: unknown) => SERVICES.find((s) => s.id === x) ?? null;

/** The service label at the top of a story's screens: its name, icon and colour (the card's). */
export type ServiceTag = { id: ServiceId | typeof KEEP; name: string; icon: string };

/**
 * Tim 2026-12-14: every screen of a story says which service it is, so the customer knows what they are doing.
 * Stories from before Project.service (null) get no label — their old "나의 이야기" stays.
 */
export function serviceTag(p: { service: string | null }): ServiceTag | null {
  if (p.service === KEEP) return { id: KEEP, name: KEEP_NAME, icon: "mic" };
  const s = serviceOf(p.service);
  return s ? { id: s.id, name: s.name, icon: s.gets[0].icon } : null;
}
/** The narrator only where it is offered (not in 2 말하는 영상). */
export const voiceFor = (s: Service, x: unknown): Voice => (s.narrator && x === "narrator" ? "narrator" : "own");
/** The price of a finished length (rounded minutes, at least 3). */
export const servicePrice = (s: Service, minutes: number) => s.base + s.perMin * Math.max(0, Math.round(minutes) - 3);
