import { Suspense } from "react";
import Link from "next/link";
import { Opening, Shell } from "@/components/v9/Shell";
import { MAKER, PROMISE_DATE, promises } from "@/components/v9/Promise";
import { helpPhone } from "@/lib/customer";

/**
 * DEC-042 D6 (설계 1-6): 우리의 약속 — seven plain lines, open to everyone, linked from the first page,
 * its footer and [도움]. The lines come from components/v9/Promise.tsx (the same numbers as the site).
 */
async function PromiseInner() {
  const list = promises(helpPhone());
  return (
    <Shell who="SayAndKeep" back="/">
      <h1>우리의 약속</h1>
      <p className="k-mute" style={{ margin: 0 }}>
        먼저 결제하고 시작하시니까, 저희가 지킬 것을 쉬운 말로 적었어요.
      </p>
      <ol className="k-promise">
        {list.map(([lead, body]) => (
          <li key={lead}>
            <b>{lead}</b>
            <span>{body}</span>
          </li>
        ))}
      </ol>
      <p className="k-mute k-small" style={{ textAlign: "center", margin: "18px 0 0" }}>
        만든 사람 · {MAKER.name} · SayAndKeep 시범 서비스
        <br />이 약속은 {PROMISE_DATE}에 정했어요. 바뀌면 이 페이지에 먼저 알려 드려요.
      </p>
      <Link className="k-link" href="/" style={{ display: "block", textAlign: "center", marginTop: 14 }}>
        처음으로
      </Link>
    </Shell>
  );
}

export default function PromisePage() {
  return (
    <Suspense fallback={<Opening />}>
      <PromiseInner />
    </Suspense>
  );
}
