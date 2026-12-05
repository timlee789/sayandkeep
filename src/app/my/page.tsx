import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { redirect } from "next/navigation";
import { Shell, STEPS } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import { db } from "@/lib/db";
import { currentAccount } from "@/lib/customer";
import { KIND_NAME, asKind, minutes } from "@/lib/price";
import { MAKING_STATUSES } from "@/lib/look";
import { isWaiting } from "@/components/v9/steps";
import { stepOf } from "@/lib/status";
import { continueStory, logout, newStory } from "../start/actions";

/**
 * G5 — 내 이야기 (Tim 2026-12-04): every story with where it is. A story we are making shows that and no button
 * ([이어서 하기] there was confusing); a story waiting for the customer has its button. [+ 새 이야기 시작하기] always.
 */
async function MyInner() {
  const a = await currentAccount();
  if (!a) redirect("/start?back=1");
  const [projects, waiting] = await Promise.all([
    db.project.findMany({ where: { accountId: a.id }, orderBy: { updatedAt: "desc" } }),
    db.payment.findFirst({ where: { accountId: a.id, status: "pending", method: "child", projectId: null } }),
  ]);
  // DEC-039: stories chosen on the first screen and not paid yet
  const chosen = new Set(
    (await db.event.findMany({ where: { type: "service_chosen", projectId: { in: projects.filter((p) => !p.paidAt).map((p) => p.id) } }, select: { projectId: true } })).map((e) => e.projectId),
  );
  const making = (p: (typeof projects)[number]) => (p.making === "v4" ? MAKING_STATUSES.includes(p.status) : isWaiting(p.status) && p.status !== "telling");
  const order = (p: (typeof projects)[number]) => (p.canceledAt ? 3 : p.status === "done" || p.status === "delivered" ? 2 : making(p) ? 1 : 0);
  const list = [...projects].sort((x, y) => order(x) - order(y));
  return (
    <Shell
      who="내 이야기"
      foot={
        <form action={newStory}>
          <Submit>+ 새 이야기 시작하기</Submit>
        </form>
      }
    >
      <h1>{projects.length ? "내 이야기" : "아직 시작한 이야기가 없어요"}</h1>
      {waiting && <p className="k-note">자녀분께 결제를 부탁하셨어요. 자녀분이 내시면 여기에 이야기가 생겨요.</p>}
      {list.map((p) => {
        const step = stepOf(p.status, Boolean(p.topic), p.making);
        const title = (
          <>
            {p.topic ?? "새 이야기"}
            <span className="k-mute k-small" style={{ fontWeight: 400 }}>
              {" "}
              · {KIND_NAME[asKind(p.videoKind)]} {minutes(p.targetSec)}분
            </span>
          </>
        );
        if (p.canceledAt) {
          return (
            <div key={p.id} className="k-card">
              <b style={{ display: "block" }}>{title}</b>
              <span className="k-mute">취소했어요 · 내신 돈은 모두 돌려 드렸어요</span>
            </div>
          );
        }
        if (!p.paidAt && chosen.has(p.id)) {
          return (
            <div key={p.id} className="k-card">
              <b style={{ display: "block" }}>{title}</b>
              <span className="k-mute">{p.status === "telling" ? "💳 결제하시면 이야기를 시작해요" : "💳 나눈 뒷이야기예요. 결제하시면 이어서 만들어요"}</span>
              <form action={continueStory.bind(null, p.id)} style={{ marginTop: 10 }}>
                <Submit>결제하기</Submit>
              </form>
            </div>
          );
        }
        if (p.status === "done") {
          return (
            <div key={p.id} className="k-card">
              <b style={{ display: "block" }}>{title}</b>
              <span className="k-mute">✓ 완성됐어요</span>
              <form action={continueStory.bind(null, p.id)} style={{ marginTop: 10 }}>
                <Submit className="k-btn k-white">보기</Submit>
              </form>
            </div>
          );
        }
        if (p.status === "delivered") {
          return (
            <div key={p.id} className="k-card">
              <b style={{ display: "block" }}>{title}</b>
              <span className="k-mute">✓ 완성됐어요. 영상과 YouTube 자료를 받아 가세요.</span>
              <form action={continueStory.bind(null, p.id)} style={{ marginTop: 10 }}>
                <Submit className="k-btn k-white">받아 가기</Submit>
              </form>
            </div>
          );
        }
        if (making(p)) {
          return (
            <div key={p.id} className="k-card">
              <b style={{ display: "block" }}>{title}</b>
              <span className="k-mute">
                {p.making === "v4" && !p.picturesOkAt ? "🎨 장면 그림을 그리고 있어요. 다 되면 문자로 알려 드려요." : "🎨 영상을 만들고 있어요. 다 되면 문자로 알려 드려요."}
              </span>
            </div>
          );
        }
        const yours =
          p.status === "video_customer_review"
            ? "🎬 영상이 완성됐어요. 보시고 알려 주세요."
            : p.status === "reading"
              ? "🎤 장면이 정해졌어요. 대본을 30초씩 읽어 녹음해 주세요."
              : p.status === "pictures_review"
              ? "🖼 장면 그림이 나왔어요. 보시고 확인해 주세요."
              : `${["①", "②", "③", "④"][step]} ${STEPS[step]} 중이에요`;
        const label = p.status === "video_customer_review" ? "영상 보기" : p.status === "pictures_review" ? "그림 보기" : p.status === "reading" ? "읽으러 가기" : "이어서 하기";
        return (
          <div key={p.id} className="k-card">
            <b style={{ display: "block" }}>{title}</b>
            <span className="k-mute">{yours}</span>
            <form action={continueStory.bind(null, p.id)} style={{ marginTop: 10 }}>
              <Submit>{label}</Submit>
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
