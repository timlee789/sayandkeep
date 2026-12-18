import { Suspense, type ReactNode } from "react";
import { MyVideosLink } from "./MyVideos";
import { helpEmail, helpPhone } from "@/lib/customer";
import Link from "next/link";
import { BackHistory, HelpButton } from "./Client";
import { StepMap } from "./StepMap";
import { CancelStory } from "./Cancel";
import { isWaiting, partOf } from "./steps";
import { Icon, iconFor } from "./Icons";
import { AccTop, isSteps7, storyOf } from "./Acc";
import { BigAsk, BigToggle } from "./Senior";
import { LAYOUT_C, screenC } from "@/lib/talking";
import type { ServiceTag } from "@/lib/services";

export { STEPS } from "./steps";
import { STEPS } from "./steps";

/** The same frame on every customer screen: name · 4 steps · [도움] · one big button at the bottom. */
/** Where "‹ 이전" goes: a page, a server action that steps the story back, or the browser's last page. */
export type Back = string | (() => Promise<void>) | "history";

/** A story screen: where the story is, for the map at the top. */
export type MapInfo = { token: string; status: string; hasTopic: boolean; account: boolean; making?: string; at7?: number };

export async function Shell({
  who,
  step = -1,
  back,
  banner,
  foot,
  map,
  service,
  mine = false,
  home = false,
  helpMore,
  wide = false,
  children,
}: {
  /** The screen's name: the heading in the top line of 내 영상 (`mine`); elsewhere the page's own h1 names it. */
  who: string;
  /** A story's service: its coloured band under the top line (Tim 2026-12-14; 시니어 UI: the band only, not the whole screen). */
  service?: ServiceTag | null;
  back?: Back;
  step?: number;
  map?: MapInfo;
  banner?: ReactNode;
  foot?: ReactNode;
  /** This is 내 영상 itself: no link to it at the top, and its name is the page's heading (Tim 2026-12-16). */
  mine?: boolean;
  /** The first page: [내 영상] at the top (검토 U2: only here and on 내 영상 itself), no [처음 화면] at the bottom. */
  home?: boolean;
  /** More in [도움] (the first page: the rules and the questions). */
  helpMore?: ReactNode;
  /** A page laid out wider on a computer (the first page, 검토 U11). */
  wide?: boolean;
  children: ReactNode;
}) {
  // DEC-045: a 7-step story shows its steps as rows around the screen instead of the 4-step map
  const acc = map ? await isSteps7(map.token) : false;
  const story = map && !acc && LAYOUT_C ? await storyOf(map.token) : null; // only screen C changes the map
  const backButton =
    back === "history" ? (
      <BackHistory />
    ) : typeof back === "string" ? (
      <Link className="k-back" href={back}>‹ 이전</Link>
    ) : back ? (
      <form action={back}>
        <button className="k-back">‹ 이전</button>
      </form>
    ) : null;
  return (
    // data-svc: the band at the top wears the colour of the service the story was started from (globals.css, .k[data-svc])
    <div className={`k${acc ? " k7" : ""}${wide ? " k-wide" : ""}`} data-k data-svc={service?.id}>
      {/* 시니어 UI 3단계 (Tim 2026-12-18, 검토 U2): one line at the top — [‹ 이전] · [⌂ 홈] · [도움], the same on every screen
          (Tim 2026-12-18 again: "맨 위에 홈으로 가는 버튼… 필요"). A story's screens add its service, one thin band under it. */}
      <header>
        <div className="k-bar">
          {backButton ?? (
            <Link className="k-logo" href="/?home=1" aria-label="SayAndKeep 처음 화면">
              Say<i>&amp;</i>Keep
            </Link>
          )}
          <span className="k-bar-t">{mine && <h1 className="k-who mv-h">{who}</h1>}</span>
          {home ? (
            <Suspense fallback={null}>
              <MyVideosLink className="k-help k-top-mine" />
            </Suspense>
          ) : (
            <Link className="k-help k-top-home" href="/?home=1" aria-label="처음 화면으로">
              <Icon name="home" /> 홈
            </Link>
          )}
          <HelpButton phone={helpPhone()} email={helpEmail()} later={step >= 0} more={helpMore} />
        </div>
        {service && (
          <div className="k-band">
            <span className="k-band-ic" aria-hidden>
              <Icon name={service.icon} />
            </span>
            <span className="k-band-name">{service.name}</span>
          </div>
        )}
        {acc ? null : map ? (
          <StepMap token={map.token} at={partOf(map.status, map.hasTopic, map.making)} waiting={isWaiting(map.status)} account={map.account} making={map.making} photos={story ? screenC(story) : false} />
        ) : step >= 0 && (
          <div className="k-steps" aria-label={`지금 ${STEPS[step]}`}>
            {STEPS.map((t, i) => (
              <div key={t} className={i < step ? "done" : i === step ? "now" : ""}>
                {t}
              </div>
            ))}
          </div>
        )}
        {banner}
      </header>
      <main>
        <BigAsk />
        {acc && map && <AccTop token={map.token} at7={map.at7} />}
        <div className="k-body">{children}</div>
        {map && <CancelStory token={map.token} />}
        {step >= 0 && (
          <p className="k-mute k-small" style={{ textAlign: "center", marginTop: 28 }}>
            하신 것은 저장돼요.{" "}
            <Link className="k-link" href="/later">
              나중에 이어서 할게요
            </Link>
          </p>
        )}
        <ShellNav mine={mine} home={home} />
      </main>
      {foot && <footer>{foot}</footer>}
    </div>
  );
}

/**
 * 시니어 UI 3단계: the bottom of every screen — the name of the house and the ways out of this screen,
 * the same three buttons everywhere (처음 화면 · 내 영상 · 글씨 크게).
 */
function ShellNav({ mine, home }: { mine: boolean; home: boolean }) {
  return (
    <nav className="k-nav" aria-label="다른 곳으로 가기">
      <div className="k-nav-row">
        {!home && (
          <Link className="k-nav-btn" href="/?home=1">
            <Icon name="home" /> 처음 화면
          </Link>
        )}
        {!mine && !home && (
          <Suspense fallback={null}>
            <MyVideosLink className="k-nav-btn" />
          </Suspense>
        )}
        <BigToggle className="k-nav-btn" />
      </div>
      <Link className="k-logo k-nav-logo" href="/?home=1" aria-label="SayAndKeep 처음 화면">
        Say<i>&amp;</i>Keep
      </Link>
    </nav>
  );
}

/** "지금은 하실 일이 없어요" — every waiting screen. UI 새 옷: one line icon instead of the emoji, shorter close line. */
export function Waiting({ icon, title, body, children }: { icon?: string; title: string; body?: ReactNode; children?: ReactNode }) {
  return (
    <div className="k-wait">
      <div className="k-wait-ic">
        <Icon name={iconFor(icon)} />
      </div>
      <h1>{title}</h1>
      {body && <p className="k-lead">{body}</p>}
      {children}
      <p className="k-mute" style={{ marginTop: 22 }}>
        화면을 닫으셔도 돼요.
      </p>
    </div>
  );
}

/** 전화번호 · 확인 번호 (Tim 2026-12-04: payment moved to the end, right before making). */
export function GateDots({ n }: { n: number; back?: boolean }) {
  const t = ["전화번호", "확인 번호"];
  return (
    <div className="k-mini">
      {t.map((x, i) => (
        <span key={x} className={i < n ? "done" : i === n ? "on" : ""}>{x}</span>
      ))}
    </div>
  );
}


/** While a page opens. */
export function Opening() {
  return <p style={{ padding: "80px 0", textAlign: "center", fontSize: 22 }}>여는 중…</p>;
}
