import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import Link from "next/link";
import { Shell } from "@/components/v9/Shell";

/** G4 — paid. The next screen (topic) is where the AI works for the first time. */
async function DoneInner({ searchParams }: PageProps<"/pay/done">) {
  const to = (await searchParams).to;
  const link = typeof to === "string" && to.startsWith("/p/") ? to : "/my";
  return (
    <Shell who="시작하기" back="/my" foot={<Link className="k-btn k-primary" href={link}>이야기 시작하기</Link>}>
      <div className="k-wait">
        <div className="big">✅</div>
        <h1>
          고맙습니다.
          <br />
          이제 시작해요
        </h1>
        <p className="k-mute">다음에 오시면 첫 화면의 [이어서 하기]를 누르세요.</p>
      </div>
    </Shell>
  );
}

export default function Done(props: PageProps<"/pay/done">) {
  return (
    <Suspense fallback={<Opening />}>
      <DoneInner {...props} />
    </Suspense>
  );
}
