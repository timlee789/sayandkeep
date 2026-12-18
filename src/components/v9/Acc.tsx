import type { ReactNode } from "react";
import Link from "next/link";
import { resolveTokenOnce } from "@/lib/access";
import { Icon } from "./Icons";
import { SheetButton } from "./Client";
import { approvedDraftOnce, readSeconds, showMinutes } from "@/lib/story";
import { voiceOf } from "@/lib/voices";
import { scriptReadDone } from "@/lib/scriptRead";
import { dollars, isPilotFree } from "@/lib/customer";
import { at7For, hidden7, isWaiting, num7, STEPS7, step7Of, steps7For } from "./steps";
import { oneStep } from "@/lib/oneStep";
import { screenC } from "@/lib/talking";
import { STEPS7_CLIPS, step7OfClips } from "@/lib/clips/common";

/** One lookup per request, shared by the parts of the frame. */
export const storyOf = async (token: string) => (await resolveTokenOnce(token))?.project ?? null;

type Story = NonNullable<Awaited<ReturnType<typeof storyOf>>>;

/** Is this story on the 7-step screen (DEC-045)? */
export async function isSteps7(token: string) {
  return Boolean((await storyOf(token))?.steps7);
}

async function where(p: Story, at7?: number) {
  // Tim 2026-12-06: every 7-step story picks at 3 대본 녹음 (내가 들어가는 영상 too: [내 목소리] reads in a popup);
  // a story already paid with no pick (older) counts as picked
  const clips = p.videoKind === "clips"; // DEC-050 ③ has its own 6 steps
  const one = !clips && oneStep(p);
  const found = clips ? step7OfClips(p.status, p) : step7Of(p.status, Boolean(p.narrationVoice) || Boolean(p.paidAt), one);
  // a screen that belongs to an earlier step than the status says (3 대본 녹음 again from [바꾸기])
  const at = at7For(one, at7 ?? found.at);
  const complete = found.complete;
  const paid = Boolean(p.paidAt);
  const done = STEPS7.map((_, i) => complete || i < at || (!clips && paid && i <= 3 && i !== at));
  return { at, complete, done, one };
}

function Row({ i, state, sub, href, end, names = STEPS7, one = false }: { i: number; state: "done" | "now" | "next"; sub?: ReactNode; href?: string; end?: ReactNode; names?: string[]; one?: boolean }) {
  if (hidden7(one, i)) return null;
  const body = (
    <>
      <span className="k-acc-n" aria-hidden>{state === "done" ? <Icon name="check" /> : num7(one, i)}</span>
      <span className="k-acc-t">
        <b>{names[i]}</b>
        {sub && <small>{sub}</small>}
      </span>
      {href && <span className="k-acc-go" aria-hidden><Icon name="chev" /></span>}
      {end && !href && <span className="k-acc-end">{end}</span>}
    </>
  );
  return href ? (
    <Link href={href} className={`k-acc-row ${state}`}>{body}</Link>
  ) : (
    <div className={`k-acc-row ${state}`} aria-current={state === "now" ? "step" : undefined}>{body}</div>
  );
}

const READER_NAME: Record<string, string> = { typecast: "성우 목소리", self_read: "내 목소리", self_original: "제 목소리 그대로", self: "내 목소리" };

/**
 * Tim 2026-12-06: what a finished step keeps in sight — 2 대본 수정: [대본 보기] (the decided script);
 * 3 대본 녹음: the voice and [바꾸기] (back to 3, until the payment). They used to sit on 4 영상 준비.
 */
async function doneExtras(p: Story, token: string, at: number, one = false): Promise<Record<number, { sub?: ReactNode; end?: ReactNode }>> {
  const out: Record<number, { sub?: ReactNode; end?: ReactNode }> = {};
  if (one) {
    // Tim 2026-12-11: 이야기 넣기 done — the script and who reads it, on the one row (no [바꾸기]: the way it was given decides)
    if (at < 1) return out;
    const draft = await approvedDraftOnce(p.id);
    if (!draft?.paragraphs.length) return out;
    const text = draft.paragraphs.map((x) => x.text);
    const v = p.narrationVoice === "typecast" ? voiceOf(p.voicePick) : null;
    const name = v ? `성우 ${v.gender === "m" ? "남자" : "여자"} 목소리` : p.narrationVoice ? "내 목소리" : "";
    out[0] = {
      sub: `대본 ${showMinutes(readSeconds(text.join(" ")))}쯤${name ? ` · ${name}` : ""}`,
      end: (
        <SheetButton label="대본 보기" className="k-tlink">
          <h3>{draft.title || p.topic || "이야기"}</h3>
          <div className="k-text">
            {text.map((t, k) => (
              <p key={k}>{t}</p>
            ))}
          </div>
        </SheetButton>
      ),
    };
    return out;
  }
  if (at > 1) {
    const draft = await approvedDraftOnce(p.id);
    if (draft?.paragraphs.length) {
      const text = draft.paragraphs.map((x) => x.text);
      out[1] = {
        sub: `대본 ${showMinutes(readSeconds(text.join(" ")))}쯤`,
        end: (
          <SheetButton label="대본 보기" className="k-tlink">
            <h3>{draft.title || p.topic || "이야기"}</h3>
            <div className="k-text">
              {text.map((t, k) => (
                <p key={k}>{t}</p>
              ))}
            </div>
          </SheetButton>
        ),
      };
    }
  }
  if (at > 2 && p.narrationVoice) {
    const v = p.narrationVoice === "typecast" ? voiceOf(p.voicePick) : null;
    const read = p.narrationVoice === "self_read" && p.steps7 && (await scriptReadDone(p.id));
    const name = v ? `성우 ${v.name}` : (READER_NAME[p.narrationVoice] ?? "목소리");
    out[2] = {
      sub: read ? `${name} · 다 읽었어요` : name,
      end: p.status === "look_confirm" && !p.paidAt ? (
        <Link className="k-tlink" href={`/p/${encodeURIComponent(token)}?reader=1`}>
          바꾸기
        </Link>
      ) : undefined,
    };
  }
  return out;
}

/**
 * Above the screen: the story's name and ONE line — where the story is ("2 / 4단계 · 결제 · 지금 여기").
 * 시니어 UI 3단계 (Tim 2026-12-18, 검토 U2): the steps were rows above and below the screen and pushed what to do
 * down to the middle; now they fold into that line and open when it is pressed (the done steps keep [대본 보기]·[바꾸기]).
 */
export async function AccTop({ token, at7 }: { token: string; at7?: number }) {
  const p = await storyOf(token);
  if (!p?.steps7) return null;
  const { at, complete, done, one } = await where(p, at7);
  const extra = p.videoKind === "clips" ? {} : await doneExtras(p, token, at, one);
  const pilot = await isPilotFree(p.accountId);
  const names = p.videoKind === "clips" ? STEPS7_CLIPS : steps7For(screenC(p), one, p.videoKind, pilot);
  const steps = STEPS7.slice(0, 6).map((_, i) => i).filter((i) => !hidden7(one, i));
  const nowSub = (
    <>
      {complete ? "완성" : isWaiting(p.status) ? "저희가 하는 중" : "지금 여기"}
      {/* DEC-043: the extras so far, always in sight (charged once at the end) */}
      {p.extraCents > 0 && !pilot && ` · 추가 ${dollars(p.extraCents)}`}
    </>
  );
  return (
    <div className="k-acc k-acc-top">
      <p className="k-acc-name">{p.topic ?? (p.videoKind === "clips" ? "새 영상" : "새 이야기")}</p>
      <details className="k-acc-fold">
        <summary>
          <span className="k-acc-n" aria-hidden>
            {complete ? <Icon name="check" /> : steps.indexOf(at) + 1}
          </span>
          <span className="k-acc-t">
            <b>{names[at]}</b>
            <small>
              {steps.indexOf(at) + 1} / {steps.length}단계 · {nowSub}
            </small>
          </span>
          <span className="k-acc-all">
            전체 순서
            <Icon name="chev" />
          </span>
        </summary>
        <div className="k-acc-list">
          {steps.map((i) => (
            <Row
              key={i}
              i={i}
              names={names}
              one={one}
              state={i === at ? (complete ? "done" : "now") : done[i] ? "done" : "next"}
              {...(i === at ? { sub: nowSub } : done[i] ? extra[i] : {})}
            />
          ))}
          <Link className="k-acc-mine" href="/my">
            내 영상 모두 보기
            <Icon name="chev" />
          </Link>
        </div>
      </details>
    </div>
  );
}
