import { Suspense } from "react";
import Link from "next/link";
import { Opening, Shell, STEPS } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import { db } from "@/lib/db";
import { currentAccount } from "@/lib/customer";
import { stepOf } from "@/lib/status";
import { continueStory } from "./start/actions";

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
  const step = stepOf(p.status, Boolean(p.topic));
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
  return (
    <Shell
      who="SayAndKeep"
      foot={
        <>
          <Link className="k-btn k-primary" href="/start">
            시작하기
          </Link>
          <Link className="k-link" style={{ textAlign: "center" }} href="/start?back=1">
            이미 시작하셨나요? 이어서 하기
          </Link>
        </>
      }
    >
      <h1 className="k-hero">
        말씀하시면,
        <br />
        영상으로 남겨 드려요
      </h1>
      <p>살아오신 이야기, 하고 싶은 말을 말씀만 하시면 글로 다듬고 YouTube 영상으로 만들어 드려요.</p>
      <div className="k-stack" style={{ marginTop: 16 }}>
        <Link className="k-btn k-white" href="/demo">
          👆 견본으로 눌러 보기
        </Link>
        <Link className="k-btn k-white" href="/how">
          어떻게 만드나요?
        </Link>
        <Link className="k-btn k-white" href="/price">
          가격은요?
        </Link>
      </div>
    </Shell>
  );
}
