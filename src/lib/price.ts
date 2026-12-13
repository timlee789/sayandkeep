import { db } from "./db";
import { SERVICES, servicePrice } from "./services";

/**
 * DEC-038/039 (Tim 2026-12-04): two services, three lengths, paid first.
 *   ① 그림 영상 (pictures): launch $10 / $15 / $20, list $5 more each
 *   ② 말하는 영상 (talking): $35 / $45 / $55, launch = list (DEC-040, Tim 2026-12-04: "전에 정한 가격 그대로")
 * Every price is an environment variable in cents, "3분,6분,9분", so it changes without code.
 */

export type VideoKind = "pictures" | "talking" | "clips";
/** DEC-050: ③ 영상 편집 (clips) — the customer's own clips edited by us; priced by the finished length (clipsPrice). */
export const VIDEO_KINDS: VideoKind[] = ["pictures", "talking", "clips"];
export const LENGTHS = [180, 360, 540] as const; // seconds: 3, 6, 9 minutes
export const MAX_SEC = LENGTHS[LENGTHS.length - 1];
/** The first screen's choice, kept through the login (api/choose → start/actions). */
export const CHOICE_COOKIE = "sk_choice";

export const KIND_NAME: Record<VideoKind, string> = { pictures: "그림 영상", talking: "말하는 영상", clips: "영상 편집" };
export const KIND_LINE: Record<VideoKind, string> = {
  pictures: "이야기를 그림으로 그리고, 성우나 고객님 목소리로 읽어요.",
  talking: "고객님 사진이 직접 말하는 모습으로 나오고, 고객님 목소리로 읽어요.",
  clips: "여행·가족 행사에서 찍어 오신 영상과 사진을 찍은 순서대로 보기 좋게 편집해요. 원하시면 목소리도 넣어요.",
};
export const KIND_POINTS: Record<VideoKind, string[]> = {
  pictures: ["장면마다 애니메이션 그림", "목소리: 성우(샘플 듣고 고르기) 또는 고객님 목소리", "사진은 있으면 그림에 참고"],
  talking: ["장면마다 사진 같은 배경 그림", "고객님 사진이 고객님 목소리로 말해요 (화면 오른쪽 아래)", "글은 화면에 큰 자막으로", "사진 한 장과 목소리가 필요해요 (대본을 30초씩 읽거나, 처음 녹음 그대로)"],
  clips: ["찍은 날짜·시각 순서대로 이어 붙여요", "흔들리거나 어두운 곳은 빼고 좋은 순간만", "편집을 먼저 보시고 고칠 곳을 말씀하세요", "원하시면 고객님 목소리나 성우 목소리를 넣어요"],
};

const DEFAULTS: Record<VideoKind, { launch: number[]; list: number[] }> = {
  pictures: { launch: [1000, 1500, 2000], list: [1500, 2000, 2500] },
  talking: { launch: [3500, 4500, 5500], list: [3500, 4500, 5500] },
  clips: { launch: [2500, 3000, 3500], list: [2500, 3000, 3500] }, // not used for the price (clipsPrice); kept so every kind has a row
};

function envList(name: string, fallback: number[]) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = raw.split(",").map((x) => Math.round(Number(x.trim())));
  return n.length === LENGTHS.length && n.every((x) => Number.isFinite(x) && x >= 0) ? n : fallback;
}

const lists = (kind: VideoKind) => ({
  launch: envList(`PRICE_${kind.toUpperCase()}_LAUNCH`, DEFAULTS[kind].launch),
  list: envList(`PRICE_${kind.toUpperCase()}_LIST`, DEFAULTS[kind].list),
});

export const asKind = (x: unknown): VideoKind => (x === "talking" ? "talking" : x === "clips" ? "clips" : "pictures");
/** The paid length that holds `sec` (3, 6 or 9 minutes); null when it is longer than 9 minutes. */
export const lengthFor = (sec: number) => LENGTHS.find((l) => sec <= l) ?? null;
export const asLength = (x: unknown) => {
  const n = Number(x);
  return (LENGTHS as readonly number[]).includes(n) ? n : LENGTHS[0];
};
export const minutes = (sec: number) => Math.round(sec / 60);

const launchLimit = () => {
  const n = Number(process.env.LAUNCH_LIMIT);
  return process.env.LAUNCH_LIMIT && Number.isFinite(n) && n >= 0 ? n : 30;
};

/** The launch price holds for the first LAUNCH_LIMIT paid stories and, if LAUNCH_UNTIL is set, until that day. */
export async function launchLeft() {
  const until = process.env.LAUNCH_UNTIL ? new Date(process.env.LAUNCH_UNTIL) : null;
  if (until && !Number.isNaN(until.getTime()) && until < new Date()) return 0;
  const used = await db.payment.count({ where: { status: "paid", stories: 1, kind: "story", couponCode: null, method: { not: "bundle" } } });
  return Math.max(0, launchLimit() - used);
}

/** What one story of this kind and length costs now. `list` is the regular price, for the crossed-out one. */
export function priceNow(kind: VideoKind, sec: number, left: number) {
  const i = Math.max(0, LENGTHS.indexOf((lengthFor(sec) ?? MAX_SEC) as (typeof LENGTHS)[number]));
  const { launch, list } = lists(kind);
  const cents = left > 0 ? Math.min(launch[i], list[i]) : list[i];
  return { cents, list: list[i], launch: left > 0 && cents < list[i], left };
}

export async function priceOf(kind: VideoKind, sec: number) {
  return priceNow(kind, sec, await launchLeft());
}

/** Every price, for the first screen: table[kind][i] for LENGTHS[i]. */
export async function priceTable() {
  const left = await launchLeft();
  const table = {} as Record<VideoKind, ReturnType<typeof priceNow>[]>;
  for (const k of VIDEO_KINDS) table[k] = LENGTHS.map((l) => priceNow(k, l, left));
  return { table, left };
}

/** DEC-021 scaled by length: 12 AI pictures and 3 moving scenes per 3 minutes. */
export const aiLimits = (sec: number) => {
  const n = LENGTHS.indexOf((lengthFor(sec) ?? MAX_SEC) as (typeof LENGTHS)[number]) + 1;
  return { aiImageMax: 12 * n, aiVideoMax: 3 * n };
};

/**
 * DEC-043 (Tim 2026-12-06): the price follows the script length, from 3 minutes (the least) to 10 minutes (the most).
 *   ① 그림 영상: $15 at 3 min, +$5 per 3 more minutes · ② 말하는 영상: $35 at 3 min, +$10 per 3 more minutes.
 * Rounded to 50 cents. Base and step are environment variables in cents (PRICE_PICTURES_BASE/STEP, PRICE_TALKING_BASE/STEP).
 */
export const MIN_SCRIPT_SEC = 180;
export const MAX_SCRIPT_SEC = 600;
const envCents = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
};
/**
 * Tim 2026-12-11: the price is the main page's table (lib/services.ts) — up to 3 minutes the base, then each minute
 * (rounded) adds the per-minute price: 이야기 그림 영상 $15 + $2, 내가 말하는 영상 $35 + $3. 3 to 10 minutes as before.
 * Tim 2026-12-12: all three services $25 + $2 a minute (services.ts).
 * (It was $5 / $10 per 3 more minutes, DEC-043; PRICE_PICTURES_* / PRICE_TALKING_* are no longer read: PRICE_STORY_* / PRICE_TALK_*.)
 */
const serviceOfKind = (kind: VideoKind) => SERVICES.find((x) => x.kind === kind) ?? SERVICES[0];
export function scriptPrice(kind: VideoKind, sec: number) {
  const s = Math.min(MAX_SCRIPT_SEC, Math.max(MIN_SCRIPT_SEC, Math.round(sec)));
  return { cents: servicePrice(serviceOfKind(kind), s / 60), sec: s, over: sec > MAX_SCRIPT_SEC + 20 };
}

/**
 * DEC-054 (Tim 2026-12-10): ③ 영상 편집 is priced by the finished length in minutes (rounded): up to 3 minutes $25,
 * then +$2 a minute, at most 20 minutes (5 min $29 · 10 min $39 · 20 min $59). The customer does not pick a length:
 * $25 is paid at the start, the minutes past 3 are added when the edit is approved (DEC-043 extras). The same price
 * with no voice, the customer's voice or a narrator. PRICE_CLIPS_BASE / PRICE_CLIPS_PER_MIN (cents) and
 * CLIPS_MAX_SEC change it without code.
 */
export const CLIPS_FREE_MIN = 3;
export const CLIPS_MAX_SEC = envCents("CLIPS_MAX_SEC", 1200);
export const CLIP_PRICE_LENGTHS = [180, 300, 600, 1200] as const; // the first screen's "값 보기" (DEC-054)
export const clipsMinutes = (sec: number) => Math.min(Math.round(CLIPS_MAX_SEC / 60), Math.max(CLIPS_FREE_MIN, Math.round(sec / 60)));
export function clipsPrice(sec: number) {
  // Tim 2026-12-11: from the main page's table (lib/services.ts, the same PRICE_CLIPS_BASE / PRICE_CLIPS_PER_MIN)
  const min = clipsMinutes(sec);
  return { cents: servicePrice(serviceOfKind("clips"), min), sec: min * 60, min };
}
/** What is paid at the start: the price up to 3 minutes. */
export const clipsBaseCents = () => clipsPrice(0).cents;
