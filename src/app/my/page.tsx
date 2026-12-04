import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { redirect } from "next/navigation";
import { Shell, STEPS } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import { db } from "@/lib/db";
import { creditsLeft, currentAccount } from "@/lib/customer";
import { stepOf } from "@/lib/status";
import { continueStory, logout, newStory } from "../start/actions";

/** G5 — 내 이야기 (coming back). Each story shows where it is and [이어서 하기]. */
async function MyInner() {
  const a = await currentAccount();
  if (!a) redirect("/start?back=1");
  const credits = await creditsLeft(a.id);
  const [projects, waiting] = await Promise.all([
    db.project.findMany({ where: { accountId: a.id }, orderBy: { createdAt: "desc" } }),
    db.payment.findFirst({ where: { accountId: a.id, status: "pending", method: "child", projectId: null } }),
  ]);
  return (
    <Shell
      who="내 이야기"
      back="/"
      foot={
        <form action={newStory}>
          <Submit className="k-btn k-white">+ 새 이야기 시작하기{credits ? ` (묶음 ${credits}편 남음)` : ""}</Submit>
        </form>
      }
    >
      <h1>{projects.length ? "다시 오셨네요" : "아직 시작한 이야기가 없어요"}</h1>
      {waiting && <p className="k-note">자녀분께 결제를 부탁하셨어요. 자녀분이 내시면 여기에 이야기가 생겨요.</p>}
      {projects.map((p) => {
        const step = stepOf(p.status, Boolean(p.topic), p.making);
        const where = p.status === "done" ? "완성됐어요" : `${["①", "②", "③", "④"][step]} ${STEPS[step]} 중이에요`;
        return (
          <div key={p.id} className="k-card">
            <b style={{ display: "block" }}>{p.topic ?? "새 이야기"}</b>
            <span className="k-mute">{where}</span>
            <form action={continueStory.bind(null, p.id)} style={{ marginTop: 10 }}>
              <Submit>{p.status === "done" ? "보기" : "이어서 하기"}</Submit>
            </form>
          </div>
        );
      })}
      <form action={logout} style={{ marginTop: 18, textAlign: "center" }}>
        <button className="k-link">이 휴대폰에서 나가기</button>
      </form>
    </Shell>
  );
}

export default function My() {
  return (
    <Suspense fallback={<Opening />}>
      <MyInner />
    </Suspense>
  );
}
