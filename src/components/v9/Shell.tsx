import type { ReactNode } from "react";
import { helpPhone } from "@/lib/customer";
import Link from "next/link";
import { BackHistory, HelpButton } from "./Client";
import { StepMap } from "./StepMap";
import { CancelStory } from "./Cancel";
import { isWaiting, partOf } from "./steps";

export { STEPS } from "./steps";
import { STEPS } from "./steps";

/** The same frame on every customer screen: name · 4 steps · [도움] · one big button at the bottom. */
/** Where "‹ 이전" goes: a page, a server action that steps the story back, or the browser's last page. */
export type Back = string | (() => Promise<void>) | "history";

/** A story screen: where the story is, for the map at the top. */
export type MapInfo = { token: string; status: string; hasTopic: boolean; account: boolean; making?: string };

export function Shell({
  who,
  step = -1,
  back,
  banner,
  foot,
  map,
  children,
}: {
  who: string;
  back?: Back;
  step?: number;
  map?: MapInfo;
  banner?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="k" data-k>
      <header>
        <div className="k-top">
          <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            {back === "history" ? (
              <BackHistory />
            ) : typeof back === "string" ? (
              <Link className="k-back" href={back}>‹ 이전</Link>
            ) : back ? (
              <form action={back}>
                <button className="k-back">‹ 이전</button>
              </form>
            ) : null}
            <span className="k-who">{who}</span>
          </span>
          <HelpButton phone={helpPhone()} later={step >= 0} />
        </div>
        {map ? (
          <StepMap token={map.token} at={partOf(map.status, map.hasTopic, map.making)} waiting={isWaiting(map.status)} account={map.account} making={map.making} />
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
        {children}
        {map && <CancelStory token={map.token} />}
        {step >= 0 && (
          <p className="k-mute k-small" style={{ textAlign: "center", marginTop: 28 }}>
            하신 것은 저장돼요.{" "}
            <Link className="k-link" href="/later">
              나중에 이어서 할게요
            </Link>
          </p>
        )}
      </main>
      {foot && <footer>{foot}</footer>}
    </div>
  );
}

/** "지금은 하실 일이 없어요" — every waiting screen. */
export function Waiting({ icon = "⏳", title, body }: { icon?: string; title: string; body?: ReactNode }) {
  return (
    <div className="k-wait">
      <div className="big">{icon}</div>
      <h1>{title}</h1>
      {body && <p className="k-mute">{body}</p>}
      <p className="k-mute" style={{ marginTop: 18 }}>
        이 화면은 닫으셔도 돼요. 다시 여시면 이어서 하실 수 있어요.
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
