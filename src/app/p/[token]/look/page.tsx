import { Suspense } from "react";
import Link from "next/link";
import { resolveToken } from "@/lib/access";
import { db } from "@/lib/db";
import { Opening, Shell } from "@/components/v9/Shell";
import { serviceTag } from "@/lib/services";

/**
 * A done part, looked at again (Tim 2026-12-01: "다른 절차 페이지로도 갈 수 있도록").
 * Read only: what was decided stays decided. To change something, the customer goes back with ‹ 이전 or asks [도움].
 */
export default function LookPage(props: PageProps<"/p/[token]/look">) {
  return (
    <Suspense fallback={<Opening />}>
      <Look {...props} />
    </Suspense>
  );
}

const TITLE: Record<string, string> = { topic: "정하신 주제", text: "정하신 글", scenes: "정하신 장면" };

async function Look({ params, searchParams }: PageProps<"/p/[token]/look">) {
  const { token } = await params;
  const what = String((await searchParams).what ?? "");
  const found = await resolveToken(token);
  const story = `/p/${token}`;
  if (!found || found.participant.role !== "subject" || found.project.flow !== "v9" || !TITLE[what]) {
    return (
      <Shell who="SayAndKeep" back="/">
        <h1>이 화면은 열 수 없어요</h1>
        <Link className="k-btn k-primary" href={found ? story : "/start?back=1"} style={{ marginTop: 16 }}>
          이야기로 돌아가기
        </Link>
      </Shell>
    );
  }
  const { project } = found;
  let body: React.ReactNode = null;
  if (what === "topic") {
    body = <div className="k-q" style={{ fontSize: "calc(var(--fs) * 1.1)" }}>‘{project.topic ?? "아직 정하지 않았어요"}’</div>;
  }
  if (what === "text") {
    const draft =
      (await db.draft.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } })) ??
      (await db.draft.findFirst({ where: { projectId: project.id, kind: "own" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } }));
    body = draft ? (
      <>
        {draft.status !== "approved" && <p className="k-mute">아직 정하기 전의 글이에요.</p>}
        <div className="k-text">
          {draft.paragraphs.map((p) => (
            <p key={p.id}>{p.text}</p>
          ))}
        </div>
      </>
    ) : (
      <p>아직 글이 없어요.</p>
    );
  }
  if (what === "scenes") {
    const sc = await db.scenario.findFirst({
      where: { projectId: project.id, status: { in: ["approved", "customer_review"] } },
      orderBy: { version: "desc" },
      include: { scenes: { orderBy: { order: "asc" } } },
    });
    body = sc ? (
      sc.scenes.map((s, i) => (
        <div key={s.id} className="k-text">
          <b>장면 {i + 1}</b> <span className="k-mute">{s.durationSec}초쯤</span>
          <p style={{ margin: "6px 0 4px" }}>{s.visual}</p>
          {s.narration.trim() && <p className="k-mute" style={{ margin: 0 }}>“{s.narration}”</p>}
        </div>
      ))
    ) : (
      <p>아직 장면이 없어요.</p>
    );
  }
  return (
    <Shell who="다시 보기" back={story} service={serviceTag(project)} foot={<Link className="k-btn k-primary" href={story}>지금 하던 곳으로</Link>}>
      <h1>{TITLE[what]}</h1>
      <p className="k-mute" style={{ margin: 0 }}>보기만 하는 화면이에요. 바꾸고 싶으시면 [도움]을 눌러 주세요.</p>
      {body}
    </Shell>
  );
}
