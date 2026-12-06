import { cache, type ReactNode } from "react";
import Link from "next/link";
import { resolveToken } from "@/lib/access";
import { ownVoicePossible } from "@/lib/reader";
import { Icon } from "./Icons";
import { dollars } from "@/lib/customer";
import { isWaiting, STEPS7, step7Of } from "./steps";

/** One lookup per request, shared by the parts of the frame. */
export const storyOf = cache(async (token: string) => (await resolveToken(token))?.project ?? null);

type Story = NonNullable<Awaited<ReturnType<typeof storyOf>>>;

/** Is this story on the 7-step screen (DEC-045)? */
export async function isSteps7(token: string) {
  return Boolean((await storyOf(token))?.steps7);
}

async function where(p: Story, at7?: number) {
  // ② without a recording to use has only one way to read → no 3 대본 녹음 choice to make
  const oneWay = p.videoKind === "talking" && !(await ownVoicePossible(p));
  const found = step7Of(p.status, Boolean(p.narrationVoice) || oneWay);
  // a screen that belongs to an earlier step than the status says (3 대본 녹음 again from [바꾸기])
  const at = at7 ?? found.at;
  const complete = found.complete;
  const paid = Boolean(p.paidAt);
  const done = STEPS7.map((_, i) => complete || i < at || (paid && i <= 3 && i !== at));
  return { at, complete, done };
}

function Row({ i, state, sub, href }: { i: number; state: "done" | "now" | "next"; sub?: ReactNode; href?: string }) {
  const body = (
    <>
      <span className="k-acc-n" aria-hidden>{state === "done" ? <Icon name="check" /> : i + 1}</span>
      <span className="k-acc-t">
        <b>{STEPS7[i]}</b>
        {sub && <small>{sub}</small>}
      </span>
      {href && <span className="k-acc-go" aria-hidden><Icon name="chev" /></span>}
    </>
  );
  return href ? (
    <Link href={href} className={`k-acc-row ${state}`}>{body}</Link>
  ) : (
    <div className={`k-acc-row ${state}`} aria-current={state === "now" ? "step" : undefined}>{body}</div>
  );
}

/** Above the screen: the story's name, the steps before this one, and this step's row (open). */
export async function AccTop({ token, at7 }: { token: string; at7?: number }) {
  const p = await storyOf(token);
  if (!p?.steps7) return null;
  const { at, complete, done } = await where(p, at7);
  return (
    <div className="k-acc k-acc-top">
      <p className="k-acc-name">{p.topic ?? "새 이야기"}</p>
      {STEPS7.slice(0, at).map((_, i) => (
        <Row key={i} i={i} state={done[i] ? "done" : "next"} />
      ))}
      <Row
        i={at}
        state={complete ? "done" : "now"}
        sub={
          <>
            {complete ? "완성" : isWaiting(p.status) ? "저희가 하는 중" : "지금 여기"}
            {/* DEC-043: the extras so far, always in sight (charged once at the end) */}
            {p.extraCents > 0 && ` · 추가 ${dollars(p.extraCents)}`}
          </>
        }
      />
    </div>
  );
}

/** Below the screen: the steps still to come, and 7 영상 리스트 (all stories) at the end. */
export async function AccBottom({ token, at7 }: { token: string; at7?: number }) {
  const p = await storyOf(token);
  if (!p?.steps7) return null;
  const { at, done } = await where(p, at7);
  return (
    <div className="k-acc k-acc-bottom">
      {STEPS7.slice(at + 1, 6).map((_, k) => {
        const i = at + 1 + k;
        return <Row key={i} i={i} state={done[i] ? "done" : "next"} />;
      })}
      <Row i={6} state="next" sub="모든 이야기 · 받기" href="/my" />
    </div>
  );
}
