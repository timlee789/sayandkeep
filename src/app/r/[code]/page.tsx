import { Suspense } from "react";
import { after } from "next/server";
import { Opening, Shell } from "@/components/v9/Shell";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/flow";
import { helpEmail } from "@/lib/customer";
import { familyWants } from "./actions";

/**
 * Tim 2026-12-12 시범 숫자: the link at the end of a finished video's YouTube description.
 * A family member who watched comes here. Counted as family_visit (once per hour per story, no personal data);
 * [우리 부모님도 만들고 싶어요] is counted as family_wants. Open to everyone (src/proxy.ts).
 */
async function FamilyInner({ params, searchParams }: PageProps<"/r/[code]">) {
  const { code } = await params;
  const thanks = (await searchParams).ok === "1";
  const project = /^[a-z0-9]{6,12}$/.test(code) ? await db.project.findFirst({ where: { id: { endsWith: code } }, select: { id: true } }) : null;
  if (project && !thanks) {
    after(() => countVisit(project.id));
  }
  const email = helpEmail();
  return (
    <Shell who="SayAndKeep">
      <h1>부모님의 인생 이야기를 영상으로</h1>
      <p className="k-mute">
        부모님이 말씀하시면, 그 이야기로 3분 영상을 만들어 드려요. 방금 보신 영상도 이렇게 만들었어요.
      </p>
      {thanks ? (
        <p className="k-note">
          <b>고맙습니다</b>
          지금은 시범 기간이라 초대받으신 분만 만들 수 있어요. 자리가 나면 먼저 알려 드릴게요.
          {email && (
            <>
              {" "}
              <a href={`mailto:${email}?subject=${encodeURIComponent("우리 부모님도 만들고 싶어요")}`}>{email}</a>로 연락처를 보내 주시면 바로 알려 드려요.
            </>
          )}
        </p>
      ) : (
        <form action={familyWants.bind(null, code)} style={{ marginTop: 16 }}>
          <button className="k-btn k-primary">우리 부모님도 만들고 싶어요</button>
        </form>
      )}
      <a className="k-link" href="/privacy" style={{ display: "block", textAlign: "center", marginTop: 14 }}>
        개인정보 안내
      </a>
    </Shell>
  );
}

async function countVisit(projectId: string) {
  const recent = await db.event.findFirst({ where: { projectId, type: "family_visit", createdAt: { gt: new Date(Date.now() - 60 * 60_000) } } });
  if (!recent) await logEvent(projectId, "family_visit");
}

export default function FamilyPage(props: PageProps<"/r/[code]">) {
  return (
    <Suspense fallback={<Opening />}>
      <FamilyInner {...props} />
    </Suspense>
  );
}
