import { after } from "next/server";
import { checkMacAlive } from "@/lib/notify";
import { Suspense } from "react";
import { resolveTokenOnce } from "@/lib/access";
import { Shell } from "@/components/v9/Shell";
import { V9Story } from "./v9/Story";

/** the 영상 만들기 action copies recordings and can take up to ~3 minutes */
export const maxDuration = 300;

/** The customer link (design v9). The old 8-stage screens (flow "v1") were removed 2026-12-13: no such story is left. */
export default function Page({ params, searchParams }: PageProps<"/p/[token]">) {
  return (
    <Suspense fallback={<p style={{ padding: "80px 0", textAlign: "center", fontSize: 22 }}>여는 중…</p>}>
      <Pick params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Pick({ params, searchParams }: PageProps<"/p/[token]">) {
  const { token } = await params;
  const found = await resolveTokenOnce(token);
  after(checkMacAlive); // Tim 2026-12-12: alert Tim's phone when the Mac worker has stopped
  if (!found || found.participant.role !== "subject" || found.project.flow === "v1") {
    return (
      <Shell who="SayAndKeep" back="/">
        <h1>이 링크는 쓸 수 없어요</h1>
        <p>링크가 바뀌었을 수 있어요. 첫 화면에서 [이어서 하기]를 누르시거나 [도움]을 눌러 주세요.</p>
        <a className="k-btn k-primary" href="/start?back=1" style={{ marginTop: 16 }}>이어서 하기</a>
      </Shell>
    );
  }
  return <V9Story token={token} found={found} sp={await searchParams} />;
}
