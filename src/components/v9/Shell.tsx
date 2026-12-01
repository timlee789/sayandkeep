import type { ReactNode } from "react";
import { helpPhone } from "@/lib/customer";
import { HelpButton } from "./Client";

export { STEPS } from "./steps";
import { STEPS } from "./steps";

/** The same frame on every customer screen: name · 4 steps · [도움] · one big button at the bottom. */
export function Shell({
  who,
  step = -1,
  banner,
  foot,
  children,
}: {
  who: string;
  step?: number;
  banner?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="k" data-k>
      <header>
        <div className="k-top">
          <span className="k-who">{who}</span>
          <HelpButton phone={helpPhone()} />
        </div>
        {step >= 0 && (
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
      <main>{children}</main>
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

/** 전화번호 · 확인 번호 · 결제 (coming back: only the first two). */
export function GateDots({ n, back }: { n: number; back?: boolean }) {
  const t = back ? ["전화번호", "확인 번호"] : ["전화번호", "확인 번호", "결제"];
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
