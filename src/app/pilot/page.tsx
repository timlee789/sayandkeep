import { Suspense } from "react";
import { Opening, Shell } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import { helpEmail, helpPhone } from "@/lib/customer";
import { safeNext } from "@/lib/pilotGate";
import { enterPilot } from "./actions";

/** Pilot gate page: asks once for the code Tim gave (see src/proxy.ts). */
async function PilotInner({ searchParams }: PageProps<"/pilot">) {
  const q = await searchParams;
  const wrong = q.wrong === "1";
  const next = safeNext(q.next);
  const help = helpPhone();
  const email = helpEmail();
  return (
    <Shell who="SayAndKeep">
      <h1>시범 서비스 중이에요</h1>
      <p className="k-mute" style={{ margin: 0 }}>안내받으신 시범 코드를 넣어 주세요. 한 번만 넣으면 돼요.</p>
      <form action={enterPilot} className="k-stack" style={{ marginTop: 16 }}>
        <input type="hidden" name="next" value={next} />
        <input className="k-input" name="code" autoCapitalize="characters" autoComplete="off" placeholder="시범 코드" aria-label="시범 코드" required autoFocus />
        {wrong && <p className="k-warn" style={{ margin: 0 }}>코드가 맞지 않아요. 다시 넣어 주세요.</p>}
        <Submit>들어가기</Submit>
      </form>
      {help && (
        <p className="k-mute" style={{ marginTop: 16 }}>
          코드를 모르시면 <a href={`tel:${help}`}>담당자에게 전화</a>해 주세요.
        </p>
      )}
      {!help && email && (
        <p className="k-mute" style={{ marginTop: 16 }}>
          코드를 모르시면 <a href={`mailto:${email}`}>{email}</a>로 알려 주세요.
        </p>
      )}
    </Shell>
  );
}

export default function Pilot(props: PageProps<"/pilot">) {
  return (
    <Suspense fallback={<Opening />}>
      <PilotInner {...props} />
    </Suspense>
  );
}
