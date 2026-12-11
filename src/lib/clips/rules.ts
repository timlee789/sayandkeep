/**
 * DEC-052 · RULES-영상편집-AI선별편집규칙-v1 (Tim 2026-12-10): "어떤 영상을 사용할건지가 편집의 80%".
 * The AI only LOOKS (look.ts: every 3–8 s segment gets a kind, a reject reason and a 0–10 score);
 * this file CHOOSES by fixed rules before Claude plans, and CHECKS the plan Claude returns.
 * Every number is here so Tim can change it in one place (RULES 8절: the four numbers still to decide are marked TIM).
 */
export const EDIT_RULES = {
  // 2-1 · 2-5 선별
  // DEC-053 (C82: 6+ / 5 left 10.5 s of 180 s): only below 4 is thrown away; the best by score fill about 80 % of
  // the customer's length (what is left after the customer's own parts); every day keeps its best piece
  minScore: 4, // the floor: a segment below this is never used to fill time
  fillShare: 0.8, // fill up to this share of the length (the length stays a maximum)
  edgeScore: 5, // the first and the last shot should score this (or be a heart)
  edgeTrimSec: 1.5, // the camera being switched on and off (first / last seconds of a file)
  // 2-3 종류마다 한도
  travelMaxShare: 0.1, // TIM 8-1: travel (driving included) at most 10 % of the video
  travelPerDay: 2, // at most 2 travel shots a day (leaving, just before arriving)
  sceneryMaxShare: 0.4,
  // 2-4 골고루
  perFileMax: 2, // shots from one original file
  perFileMaxLong: 3, // … 3 when the file is long and changes
  longFileSec: 120,
  sameFileGapSec: 4, // two shots from one file at least this far apart (novelty in the look marks the same picture)
  dupMinutes: 10, // same kind, same place, within 10 minutes → near-duplicate, keep the best
  // 3 편집
  sec: { people: [4, 8], scenery: [3, 5], food: [3, 5], travel: [3, 4], arrival: [3, 5] } as Record<Kind, [number, number]>,
  photoSec: 3.5,
  maxShotSec: 15,
  sameKindRunMax: 2, // never 3 of one kind in a row …
  runExempt: ["people"] as Kind[], // … except people: a family video may stay on its people
  dayDissolveSec: 0.5, // hard cuts; a short dissolve only where the day changes
  endFadeSec: 2,
  travelZoom: 1.08, // 3-8: driving shots a little closer, so the dashboard and glare go
  // 4 마무리
  titleSec: 2.5, // the one title, from the customer's words
  onlyTitleText: true, // TIM 8-3: no chapter names or other words on the picture
  endCard: false, // TIM 8-3: no ending card (it is words too); the video fades to black
  musicUnderTalkDb: -12,
  placeSoundUnderMusic: 0.12, // place sound where no one talks (wind, cars) almost off
  // 5 목소리
  aiVoiceDraft: true, // TIM 8-4: when the customer adds a voice, show an AI draft (facts from their answers only)
  // 2-5 길이
  shorterWhenThin: true, // TIM 8-2: the chosen length is a maximum; less good material → a shorter video (price: not yet)
  thinUploadSec: 300, // under 5 minutes of video: tell the customer before they pay
};

export const KINDS = ["people", "scenery", "food", "travel", "arrival"] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_NAME: Record<Kind, string> = { people: "사람", scenery: "풍경", food: "음식·물건", travel: "이동", arrival: "도착·간판" };
export const REJECTS = ["shake", "blur", "mistake", "sky", "glare", "stranger"] as const;
export type Reject = (typeof REJECTS)[number];
export const REJECT_NAME: Record<Reject, string> = { shake: "흔들림", blur: "흐림·노출", mistake: "실수 장면", sky: "하늘만", glare: "앞유리 반사", stranger: "남의 얼굴·번호판" };

/** What the look step writes for every 3–8 s segment (and for a photo). */
export type Segment = {
  start: number;
  end: number;
  what: string;
  kind: Kind;
  reject: Reject | "";
  people: number; // 0–4
  place: number; // 0–3
  quality: number; // 0–2
  novelty: number; // 0–1
};
const clamp = (n: number, hi: number) => Math.max(0, Math.min(hi, Math.round(Number(n) || 0)));
export const scoreOf = (s: Pick<Segment, "people" | "place" | "quality" | "novelty">) => clamp(s.people, 4) + clamp(s.place, 3) + clamp(s.quality, 2) + clamp(s.novelty, 1);

/** One usable piece the program may choose: a segment cut to the length its kind allows. */
export type Cand = {
  key: string; // "c01" — what Claude sees
  clip: string; // Clip.id
  file: string; // the original's name (for the report)
  in: number;
  out: number;
  kind: Kind;
  score: number;
  what: string;
  at: number; // ms, shooting time of the piece's start
  day: number; // 1, 2, …
  place: string;
  photo: boolean;
  talk: boolean; // someone speaks in it (keep the place sound)
  said?: string;
  heart?: boolean; // DEC-053: a part the customer picked — always used, score 10, outside every limit (shaky too)
};
export const candSec = (c: Pick<Cand, "in" | "out">) => c.out - c.in;

export type ClipIn = {
  id: string;
  name: string;
  kind: string; // video | photo
  durationSec: number | null;
  at: number; // ms (the clip's time, already filled for clips without one)
  day: number;
  place: string;
  segments: Segment[];
  bigFace: { start: number; end: number }[];
  speech: { start: number; end: number; text: string }[];
  picked: { in: number; out: number }[]; // DEC-053: the parts the customer picked (hearts.ts piecesOf) — then only these
};

/** Every segment → zero or one candidate (rejects, too-short pieces and big faces when asked are left out). */
export function candidates(clips: ClipIn[], opts: { noBigFace: boolean }) {
  const R = EDIT_RULES;
  const out: Cand[] = [];
  const rejected: { clip: string; why: Reject; sec: number }[] = [];
  for (const c of clips) {
    const dur = c.durationSec ?? 0;
    // DEC-053: the parts the customer picked ([여기부터]…[여기까지]) — used as they are, even shaky, and nothing else
    // from this file (Tim: "고객이 정해놓은 영상에서는 AI가 다른 장면을 더 고르지 않고")
    for (const h of c.picked) {
      const mid = (h.in + h.out) / 2;
      const seg = c.segments.find((g) => g.start <= mid && g.end > mid);
      const said = c.speech.filter((x) => x.end > h.in && x.start < h.out).map((x) => x.text);
      const kind: Kind = seg && (KINDS as readonly string[]).includes(seg.kind) ? seg.kind : "people";
      out.push({
        key: "",
        clip: c.id,
        file: c.name,
        in: h.in,
        out: h.out,
        kind,
        score: 10,
        what: `고객이 고른 곳${seg?.what ? ` · ${seg.what}` : ""}`,
        at: c.at + h.in * 1000,
        day: c.day,
        place: c.place,
        photo: c.kind === "photo",
        talk: said.length > 0,
        said: said.join(" ") || undefined,
        heart: true,
      });
    }
    if (c.picked.length) continue;
    for (const s of c.segments) {
      const kind: Kind = (KINDS as readonly string[]).includes(s.kind) ? s.kind : "scenery";
      if (s.reject) {
        rejected.push({ clip: c.id, why: s.reject as Reject, sec: Math.max(0, s.end - s.start) });
        continue;
      }
      let a: number, b: number;
      if (c.kind === "photo") {
        a = 0;
        b = R.photoSec;
      } else {
        const lo = Math.max(s.start, R.edgeTrimSec);
        const hi = Math.min(s.end, dur - R.edgeTrimSec);
        const [min, max] = R.sec[kind];
        if (hi - lo < min - 0.5) continue;
        const len = Math.min(hi - lo, max);
        a = lo + (hi - lo - len) / 2; // the middle of the segment
        b = a + len;
      }
      if (opts.noBigFace && c.bigFace.some((f) => f.start < b && f.end > a)) continue;
      const said = c.speech.filter((x) => x.end > a && x.start < b).map((x) => x.text);
      out.push({
        key: "",
        clip: c.id,
        file: c.name,
        in: +a.toFixed(1),
        out: +b.toFixed(1),
        kind,
        score: scoreOf(s),
        what: s.what,
        at: c.at + a * 1000,
        day: c.day,
        place: c.place,
        photo: c.kind === "photo",
        talk: said.length > 0 && kind === "people",
        said: said.join(" ") || undefined,
      });
    }
  }
  out.sort((x, y) => x.at - y.at);
  out.forEach((c, i) => (c.key = `c${String(i + 1).padStart(2, "0")}`));
  return { all: out, rejected };
}

/**
 * What the travel / scenery shares are measured on: the video's length, but never less than fillShare of the
 * customer's length. (C82: measured on a short result, every drop made the result shorter and dropped more.)
 */
export const shareBase = (sec: number, maxSec: number) => Math.max(sec, EDIT_RULES.fillShare * maxSec);

const KIND_RANK: Record<Kind, number> = { people: 0, arrival: 1, food: 2, scenery: 3, travel: 4 };
const better = (x: Cand, y: Cand) => y.score - x.score || KIND_RANK[x.kind] - KIND_RANK[y.kind] || x.at - y.at;

/** Same kind (not people), same day and place, within dupMinutes — a near-duplicate of a chosen piece. */
function nearDup(c: Cand, chosen: Cand[]) {
  return chosen.some(
    (o) =>
      o.kind === c.kind &&
      c.kind !== "people" &&
      o.day === c.day &&
      Math.abs(o.at - c.at) <= EDIT_RULES.dupMinutes * 60000 &&
      (o.clip === c.clip || (o.place && o.place === c.place) || c.kind === "travel"),
  );
}

/**
 * 2-3 · 2-4 · 2-5 with DEC-053: the program's choice.
 *   1. the parts the customer picked, all of them (outside every limit; DEC-054: the length is the AI's part plus
 *      them, at most 20 minutes — past that the screens ask the customer to pick less; never cut quietly)
 *   2. every day its best piece (4+)
 *   3. the best by score (4+) within the limits, up to fillShare of the length
 * The length is a maximum, never a target to fill with weak pieces.
 */
export function choose(all: Cand[], clipSec: Map<string, number>, maxSec: number) {
  const R = EDIT_RULES;
  const hearts = all.filter((c) => c.heart);
  const chosen: Cand[] = [...hearts];
  const total = () => chosen.reduce((n, c) => n + candSec(c), 0);
  const kindSec = (k: Kind) => chosen.filter((c) => c.kind === k && !c.heart).reduce((n, c) => n + candSec(c), 0);
  const fileMax = (clip: string) => ((clipSec.get(clip) ?? 0) >= R.longFileSec ? R.perFileMaxLong : R.perFileMax);
  const canAdd = (c: Cand, upTo: number) => {
    if (chosen.includes(c)) return false;
    if (total() + candSec(c) > upTo) return false;
    const same = chosen.filter((o) => o.clip === c.clip);
    if (same.filter((o) => !o.heart).length >= fileMax(c.clip)) return false;
    if (same.some((o) => c.in < o.out + R.sameFileGapSec && o.in < c.out + R.sameFileGapSec)) return false;
    if (nearDup(c, chosen)) return false;
    if (c.kind === "travel") {
      if (chosen.filter((o) => o.kind === "travel" && o.day === c.day && !o.heart).length >= R.travelPerDay) return false;
      if (kindSec("travel") + candSec(c) > R.travelMaxShare * maxSec) return false;
    }
    if (c.kind === "scenery" && kindSec("scenery") + candSec(c) > R.sceneryMaxShare * maxSec) return false;
    return true;
  };
  const usable = all.filter((c) => !c.heart && c.score >= R.minScore);
  // 2. every day at least once (its best piece; people and arrivals before roads)
  for (const day of [...new Set(usable.map((c) => c.day))]) {
    if (chosen.some((c) => c.day === day)) continue;
    const best = usable.filter((c) => c.day === day).sort(better).find((c) => canAdd(c, maxSec));
    if (best) chosen.push(best);
  }
  // 3. the best by score up to about 80 % of the length; DEC-054: the customer's parts are on top of the AI's part
  const heartSec = hearts.reduce((n, c) => n + candSec(c), 0);
  const fill = Math.max(total(), heartSec + R.fillShare * Math.max(0, maxSec - heartSec));
  for (const c of [...usable].sort(better)) if (canAdd(c, fill)) chosen.push(c);
  // the shares on the length (shareBase): drop the weakest travel / scenery (never a heart) until they fit
  const dropWeakest = (k: Kind, share: number) => {
    for (let guard = 0; guard < 200; guard++) {
      const mine = chosen.filter((c) => c.kind === k && !c.heart);
      if (!mine.length || kindSec(k) <= share * shareBase(total(), maxSec) + 0.01) break;
      chosen.splice(chosen.indexOf(mine.sort(better).pop()!), 1);
    }
  };
  dropWeakest("travel", R.travelMaxShare);
  dropWeakest("scenery", R.sceneryMaxShare);
  chosen.sort((x, y) => x.at - y.at);
  // spares: the next best of every day (for the customer's [빼기] and for a voice that needs room)
  const spare: Cand[] = [];
  for (const day of [...new Set(usable.map((c) => c.day))]) {
    for (const c of usable.filter((x) => x.day === day && !chosen.includes(x)).sort(better)) {
      if (spare.filter((s) => s.day === day).length >= 4) break;
      if (!nearDup(c, [...chosen, ...spare]) && !chosen.some((o) => o.clip === c.clip && Math.abs(o.in - c.in) < R.sameFileGapSec)) spare.push(c);
    }
  }
  return { chosen, spare };
}

/** What a plan looks like by the rules (also the comparison report). */
export type Stats = {
  sec: number;
  shots: number;
  travelPct: number;
  peoplePct: number;
  sceneryPct: number;
  maxPerFile: number;
  files: number;
  lowScore: number; // shots below the floor (minScore)
  hearts?: number; // DEC-053: the customer's hearts in the plan
  runs3: number; // places where 3 of one (non-exempt) kind follow each other
};
export type RuleShot = { clip: string; in: number; out: number; kind?: Kind; score?: number; heart?: boolean };
export function statsOf(shots: RuleShot[]): Stats {
  const sec = shots.reduce((n, s) => n + (s.out - s.in), 0) || 1;
  const of = (k: Kind) => shots.filter((s) => s.kind === k).reduce((n, s) => n + (s.out - s.in), 0);
  const per = new Map<string, number>();
  for (const s of shots) per.set(s.clip, (per.get(s.clip) ?? 0) + 1);
  let runs3 = 0;
  for (let i = 2; i < shots.length; i++) {
    const k = shots[i].kind;
    // the customer's own parts in a row are their choice, not a break
    if (k && !EDIT_RULES.runExempt.includes(k) && shots[i - 1].kind === k && shots[i - 2].kind === k && ![shots[i], shots[i - 1], shots[i - 2]].some((x) => x.heart)) runs3++;
  }
  const pct = (n: number) => Math.round((n / sec) * 100);
  return {
    sec: Math.round(sec),
    shots: shots.length,
    travelPct: pct(of("travel")),
    peoplePct: pct(of("people")),
    sceneryPct: pct(of("scenery")),
    maxPerFile: Math.max(0, ...per.values()),
    files: per.size,
    lowScore: shots.filter((s) => !s.heart && s.score !== undefined && s.score < EDIT_RULES.minScore).length,
    runs3,
    hearts: shots.filter((s) => s.heart).length,
  };
}

/** 6절 검사: what in the plan breaks the rules (Korean, for Claude to fix; empty = fine). */
export function breaks(shots: (RuleShot & { day?: number })[], maxSec: number, clipSec: Map<string, number>): string[] {
  const R = EDIT_RULES;
  const out: string[] = [];
  const st = statsOf(shots);
  // DEC-053: hearts are outside the limits; the shares are on shareBase
  const base = shareBase(st.sec, maxSec);
  const share = (k: Kind) => Math.round((shots.filter((s) => s.kind === k && !s.heart).reduce((n, s) => n + s.out - s.in, 0) / base) * 100);
  if (share("travel") > R.travelMaxShare * 100 + 1) out.push(`이동 장면이 ${share("travel")}% — ${R.travelMaxShare * 100}% 이하로`);
  if (share("scenery") > R.sceneryMaxShare * 100 + 1) out.push(`풍경이 ${share("scenery")}% — ${R.sceneryMaxShare * 100}% 이하로`);
  const per = new Map<string, number>();
  for (const s of shots) if (!s.heart) per.set(s.clip, (per.get(s.clip) ?? 0) + 1);
  for (const [clip, n] of per) if (n > ((clipSec.get(clip) ?? 0) >= R.longFileSec ? R.perFileMaxLong : R.perFileMax)) out.push(`한 파일에서 ${n}토막 — ${R.perFileMax}토막까지`);
  st.lowScore = statsOf(shots.filter((s) => !s.heart)).lowScore;
  if (st.runs3) out.push(`같은 종류(사람 말고)가 3번 연달아 ${st.runs3}곳`);
  if (st.lowScore) out.push(`${R.minScore}점 아래 토막 ${st.lowScore}개`);
  if (shots.some((s) => !s.heart && s.out - s.in > R.maxShotSec + 0.05)) out.push(`${R.maxShotSec}초가 넘는 토막`);
  const heartSum = shots.filter((s) => s.heart).reduce((n, s) => n + s.out - s.in, 0);
  if (st.sec > Math.max(maxSec, heartSum) * 1.05) out.push(`길이 ${st.sec}초 — 최대 ${maxSec}초`);
  const first = shots[0];
  if (first && !first.heart && (first.score ?? 10) < R.edgeScore) out.push(`첫 장면이 약함(점수 ${R.edgeScore} 미만)`);
  const last = shots[shots.length - 1];
  if (last && !last.heart && ((last.score ?? 10) < R.edgeScore || last.kind === "travel")) out.push("마지막 장면이 약함(사람이나 좋은 풍경으로)");
  return out;
}
