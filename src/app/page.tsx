import { Suspense } from "react";
import Link from "next/link";
import { Opening, Shell, STEPS } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import { db } from "@/lib/db";
import { currentAccount } from "@/lib/customer";
import { stepOf } from "@/lib/status";
import { continueStory } from "./start/actions";
import { Landing } from "@/components/v9/Landing";

/** H1 — the first page. Open to everyone: no login, no AI, no database (DEC-017). */
export default function Home() {
  return (
    <Suspense fallback={<Opening />}>
      <WithResume />
    </Suspense>
  );
}

/** Someone already logged in on this phone sees their unfinished story first, with one big [이어서 하기]. */
async function WithResume() {
  const a = await currentAccount();
  if (!a) return <Plain />;
  const p = await db.project.findFirst({ where: { accountId: a.id, status: { not: "done" } }, orderBy: { updatedAt: "desc" } });
  if (!p) return <Plain />;
  const step = stepOf(p.status, Boolean(p.topic), p.making);
  return (
    <Shell
      who="SayAndKeep"
      foot={
        <>
          <form action={continueStory.bind(null, p.id)}>
            <Submit>이어서 하기</Submit>
          </form>
          <Link className="k-link" style={{ textAlign: "center" }} href="/my">
            다른 이야기 보기
          </Link>
        </>
      }
    >
      <h1 className="k-hero">다시 오셨네요</h1>
      <div className="k-card">
        <b style={{ display: "block", fontSize: "calc(var(--fs) * 1.05)" }}>{p.topic ?? "새 이야기"}</b>
        <span className="k-mute">
          {["①", "②", "③", "④"][step]} {STEPS[step]} 중이에요. 하던 곳부터 이어서 하시면 돼요.
        </span>
      </div>
    </Shell>
  );
}

function Plain() {
  return <Landing />;
}
