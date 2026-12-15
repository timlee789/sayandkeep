import { Suspense } from "react";
import { Opening } from "@/components/v9/Shell";
import { redirect } from "next/navigation";
import { Shell, STEPS } from "@/components/v9/Shell";
import { ConfirmButton, Submit } from "@/components/v9/Client";
import { db } from "@/lib/db";
import { canHide, currentAccountOnce, emptyDraft } from "@/lib/customer";
import { KIND_NAME, asKind, minutes } from "@/lib/price";
import { MAKING_STATUSES } from "@/lib/look";
import { at7For, isWaiting, num7, step7Of, steps7For } from "@/components/v9/steps";
import { oneStep } from "@/lib/oneStep";
import { Icon } from "@/components/v9/Icons";
import { KEEP_FILES_DAYS } from "@/lib/texts";
import { stepOf } from "@/lib/status";
import { screenC } from "@/lib/talking";
import { STEPS7_CLIPS, step7OfClips } from "@/lib/clips/common";
import { continueStory, hideMine, logout, newStory } from "../start/actions";
import { KEEP, KEPT, notKeep } from "@/lib/keep/rules";

/** "2027년 12월 6일" */
const day = (d: Date) => `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;

/**
 * DEC-045 (Tim 2026-12-06): 7 영상 리스트 — the account's one list. Every story is one row: where it is and one button;
 * a story opens to its own steps 1~6. A finished video is kept here for a year (DEC-044) to download any time.
 *
 * G5 — 내 이야기 (Tim 2026-12-04): every story with where it is. A story we are making shows that and no button
 * ([이어서 하기] there was confusing); a story waiting for the customer has its button. [+ 새 이야기 시작하기] always.
 */
async function MyInner({ searchParams }: PageProps<"/my">) {
  const a = await currentAccountOnce();
  if (!a) redirect("/start?back=1");
  const refund = (await searchParams).refund === "1"; // back from Stripe, paid for a story erased meanwhile (lib/stripe.ts)
  const [all, waiting] = await Promise.all([
    // Tim 2026-12-12: a story the customer took off the list ([지우기]) is not shown
    db.project.findMany({ where: { accountId: a.id, hiddenAt: null, ...notKeep }, orderBy: { updatedAt: "desc" } }),
    db.payment.findFirst({ where: { accountId: a.id, status: "pending", method: "child", projectId: null } }),
  ]);
  // 말씀만 하세요: the keep stories are not in this list; one card leads to their shelf
  const keeps = await db.project.findMany({ where: { accountId: a.id, service: KEEP, hiddenAt: null }, select: { status: true } });
  const keptN = keeps.filter((k) => k.status === KEPT).length;
  const keepOpen = keeps.some((k) => k.status !== KEPT);
  // DEC-039: stories chosen on the first screen and not paid yet
  const chosen = new Set(
    (await db.event.findMany({ where: { type: "service_chosen", projectId: { in: all.filter((p) => !p.paidAt).map((p) => p.id) } }, select: { projectId: true } })).map((e) => e.projectId),
  );
  // Tim 2026-12-12: a story with nothing in it yet (a service picked, then back) is not a story to list —
  // [+ 새 이야기] uses it again anyway (startDraft)
  const empty = new Set(
    (await Promise.all(all.filter((p) => !p.paidAt && !chosen.has(p.id)).map(async (p) => ((await emptyDraft(p.id)) ? p.id : null)))).filter(Boolean),
  );
  const projects = all.filter((p) => !empty.has(p.id));
  const making = (p: (typeof projects)[number]) => (p.making === "v4" ? MAKING_STATUSES.includes(p.status) : isWaiting(p.status) && p.status !== "telling");
  const NEEDS = ["reading", "pictures_review", "video_customer_review"];
  const order = (p: (typeof projects)[number]) =>
    p.canceledAt || p.stoppedAt ? 4 : NEEDS.includes(p.status) ? 0 : !p.paidAt ? 1 : p.status === "done" || p.status === "delivered" ? 3 : 2;
  // Tim 2026-12-11: 내 영상 — the finished videos first, each to watch and download right in its row
  const isDone = (p: (typeof projects)[number]) => !p.canceledAt && (p.status === "done" || p.status === "delivered");
  const finished = projects.filter(isDone).sort((x, y) => +(y.deliveredAt ?? y.updatedAt) - +(x.deliveredAt ?? x.updatedAt));
  const list = projects.filter((p) => !isDone(p)).sort((x, y) => order(x) - order(y));
  return (
    <Shell
      who="내 영상"
      foot={
        <form action={newStory}>
          <Submit>+ 새 이야기</Submit>
        </form>
      }
    >
      <h1>{projects.length ? "내 영상" : "아직 만든 영상이 없어요"}</h1>
      {projects.some((p) => p.steps7) && <p className="k-mute" style={{ margin: 0 }}>완성 뒤 1년 동안 보관해요</p>}
      {keeps.length > 0 && (
        <a className="k-card" href="/keep" style={{ display: "block" }}>
          <b style={{ display: "block" }}>내 이야기 보관함</b>
          <span className="k-mute">
            간직한 이야기 {keptN}개{keepOpen ? " · 쓰던 이야기 이어서 하기" : ""}
          </span>
        </a>
      )}
      {refund && <p className="k-note">지우신 이야기의 결제가 들어왔어요. 영상은 만들지 않아요. 저희가 확인하고 돌려 드릴게요.</p>}
      {waiting && <p className="k-note">자녀분께 결제를 부탁하셨어요. 자녀분이 내시면 여기에 이야기가 생겨요.</p>}
      {finished.length > 0 && (
        <section className="k-done">
          <h2>완성된 영상 {finished.length}편</h2>
          {finished.map((p) => (
            <Finished key={p.id} p={p} />
          ))}
        </section>
      )}
      {finished.length > 0 && list.length > 0 && <h2 className="k-done-h">만드는 영상</h2>}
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
        if (p.steps7) return <Row7 key={p.id} p={p} pilot={a.pilotFree} />;
        if (p.canceledAt) {
          return (
            <div key={p.id} className="k-card">
              <b style={{ display: "block" }}>{title}</b>
              <span className="k-mute">취소했어요 · 내신 돈은 모두 돌려 드렸어요</span>
              <Hide p={p} />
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
              <Hide p={p} />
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
                {p.making === "v4" && !p.picturesOkAt && !screenC(p) ? "🎨 장면 그림을 그리고 있어요. 다 되면 문자로 알려 드려요." : "🎨 영상을 만들고 있어요. 다 되면 문자로 알려 드려요."}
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
              ? screenC(p)
                ? "📷 영상에 넣을 사진이 있으면 넣어 주세요. 안 넣으셔도 돼요."
                : "🖼 장면 그림이 나왔어요. 보시고 확인해 주세요."
              : `${["①", "②", "③", "④"][step]} ${STEPS[step]} 중이에요`;
        const label = p.status === "video_customer_review" ? "영상 보기" : p.status === "pictures_review" ? (screenC(p) ? "사진 넣기" : "그림 보기") : p.status === "reading" ? "읽으러 가기" : "이어서 하기";
        return (
          <div key={p.id} className="k-card">
            <b style={{ display: "block" }}>{title}</b>
            <span className="k-mute">{yours}</span>
            <form action={continueStory.bind(null, p.id)} style={{ marginTop: 10 }}>
              <Submit>{label}</Submit>
            </form>
            <Hide p={p} />
          </div>
        );
      })}
      <form action={logout} style={{ marginTop: 18, textAlign: "center" }}>
        <button className="k-link">이 휴대폰에서 나가기</button>
      </form>
    </Shell>
  );
}

export default function My(props: PageProps<"/my">) {
  return (
    <Suspense fallback={<Opening />}>
      <MyInner {...props} />
    </Suspense>
  );
}

/** Tim 2026-12-11: one finished video — watch it here (▶ 보기 opens the player), download it, or open the story. */
function Finished({ p }: { p: P & { autoVideoPath: string | null; targetSec: number | null } }) {
  const until = new Date((p.deliveredAt ?? p.updatedAt).getTime() + KEEP_FILES_DAYS * 24 * 3600 * 1000);
  const src = `/api/file/video/${p.id}`;
  return (
    <div className="k-dv">
      <div className="k-dv-t">
        <Icon name="film" />
        <span>
          <b>{p.topic ?? "내 영상"}</b>
          <span>
            {KIND_NAME[asKind(p.videoKind)]} · {day(until)}까지 보관
          </span>
        </span>
      </div>
      {p.autoVideoPath ? (
        <>
          <details className="k-dv-play">
            <summary className="k-btn k-primary">▶ 보기</summary>
            <video className="k-video" src={src} controls playsInline preload="metadata" />
          </details>
          <a className="k-btn k-white" href={`${src}?dl=1`} download>
            <Icon name="download" /> 받기 (휴대폰에 저장)
          </a>
        </>
      ) : (
        <form action={continueStory.bind(null, p.id)}>
          <Submit className="k-btn k-primary">열어서 보기</Submit>
        </form>
      )}
      {p.autoVideoPath && (
        <form action={continueStory.bind(null, p.id)}>
          <button className="k-link">YouTube 자료 · 자세히</button>
        </form>
      )}
    </div>
  );
}

type P = { editOkAt?: Date | null; id: string; topic: string | null; status: string; videoKind: string | null; layoutC: boolean; paidAt: Date | null; canceledAt: Date | null; stoppedAt: Date | null; narrationVoice: string | null; service?: string | null; steps7?: boolean; deliveredAt: Date | null; updatedAt: Date };

/** One 7-step story in 영상 리스트: a mark, the name, where it is, one button. */
function Row7({ p, pilot = false }: { p: P; pilot?: boolean }) {
  const clips = p.videoKind === "clips"; // DEC-050 ③
  const one = !clips && oneStep(p); // Tim 2026-12-11: 이야기 넣기 · 5 steps
  const found = clips ? step7OfClips(p.status, p) : step7Of(p.status, Boolean(p.narrationVoice), one);
  const [at, complete] = [at7For(one, found.at), found.complete];
  const names = clips ? STEPS7_CLIPS : steps7For(screenC(p), one, p.videoKind, pilot);
  const open = continueStory.bind(null, p.id);
  const btn = (label: React.ReactNode, white = false) => (
    <form action={open}>
      <Submit className={`k-btn ${white ? "k-white" : "k-primary"} k-vbtn`}>{label}</Submit>
    </form>
  );
  let line: string;
  let action: React.ReactNode = null;
  let dim = false;
  // A5 (Tim 2026-12-13): a pilot customer paid nothing
  if (p.canceledAt) [line, dim] = [pilot ? "그만둔 영상" : "취소 · 전액 돌려 드렸어요", true];
  else if (p.stoppedAt && !p.paidAt) [line, action, dim] = [clips ? "쉬는 영상 · 올리신 것은 그대로 있어요" : "쉬는 이야기 · 글은 그대로 있어요", btn("보기", true), true];
  else if (complete) {
    const until = new Date((p.deliveredAt ?? p.updatedAt).getTime() + KEEP_FILES_DAYS * 24 * 3600 * 1000);
    line = `완성 · ${day(until)}까지 보관`;
    action = btn(<><Icon name="play" /> 보기 · 받기</>); // A11 (Tim 2026-12-13): it opens the video page (watch, download there)
  } else if (p.status === "pictures_review") [line, action] = [screenC(p) ? "영상에 넣을 사진을 골라 주세요 (안 넣으셔도 돼요)" : "장면 그림이 나왔어요 · 확인해 주세요", btn("열기")];
  else if (p.status === "video_customer_review") [line, action] = ["영상이 나왔어요 · 확인해 주세요", btn("열기")];
  else if (p.status === "reading") [line, action] = ["대본을 읽어 녹음해 주세요", btn("열기")];
  else if (p.status === "edit_review") [line, action] = ["편집본이 나왔어요 · 확인해 주세요", btn("열기")];
  else if (p.status === "voice_pick" || p.status === "voice_script") [line, action] = ["넣을 목소리를 정해 주세요", btn("열기")];
  else if (p.status === "voice_reading") [line, action] = ["장마다 읽어 녹음해 주세요", btn("열기")];
  else if (p.status === "clips_final_review") [line, action] = ["영상이 나왔어요 · 확인해 주세요 (원하시면 목소리를 넣을 수 있어요)", btn("열기")];
  else if (!p.paidAt) [line, action] = [`${clips ? "준비 중" : "쓰는 중"} · ${num7(one, at)} ${names[at]}`, btn("이어서")];
  else [line, action] = [`만드는 중 · ${num7(one, at)} ${names[at]}`, btn("열기", true)];
  return (
    <div className={`k-vrow${dim ? " dim" : ""}`}>
      <span className="k-vmark" aria-hidden>
        <Icon name={complete ? "film" : "book"} />
      </span>
      <span className="k-vt">
        <b>{p.topic ?? (clips ? "새 영상" : "새 이야기")}</b>
        <span>{line}</span>
        <Hide p={p} />
      </span>
      {action}
    </div>
  );
}

/** Tim 2026-12-12: [지우기] — only on a story not paid for, or canceled. Asks once; then the story is really deleted (erase.ts). */
function Hide({ p }: { p: P }) {
  if (!canHide(p)) return null;
  return (
    <ConfirmButton
      className="k-tlink k-hide"
      label="지우기"
      title="이 이야기를 지울까요?"
      body="녹음과 글이 모두 지워져요. 지우면 되살릴 수 없어요."
      yes="네, 지울게요"
      no="그대로 둘게요"
      action={hideMine.bind(null, p.id)}
    />
  );
}
