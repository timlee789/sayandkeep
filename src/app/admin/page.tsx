import { after, connection } from "next/server";
import { checkMacAlive } from "@/lib/notify";
import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import AdminShell from "@/components/AdminShell";
import TestMark from "@/components/TestMark";
import TextTodos from "@/components/TextTodos";
import { CreateProjectForm } from "@/components/AdminForms";
import { adminBoard, agoText, NEXT_LABEL, PHASES, type BoardRow, type Next } from "@/lib/adminBoard";
import { dueTexts } from "@/lib/texts";
import { channelVideos } from "@/lib/channel";
import { createProject } from "./actions";

/**
 * Tim 2026-12-04: the admin home. On top, what Tim has to do now (texts to send, things to approve,
 * stories that seem stuck). Below, every story by step: which customer, which story, where it is,
 * whose turn it is and for how long. Old-way stories and test data are folded away at the bottom.
 */
export default function AdminHome() {
  return (
    <Suspense fallback={<p className="p-10 text-center text-stone-500">여는 중…</p>}>
      <AdminShell wide texts={false}>
        <Board />
      </AdminShell>
    </Suspense>
  );
}

const NEXT_STYLE: Record<Next, string> = {
  tim: "bg-amber-100 text-amber-900 ring-amber-300",
  customer: "bg-sky-50 text-sky-900 ring-sky-200",
  ai: "bg-stone-100 text-stone-700 ring-stone-200",
  end: "bg-emerald-50 text-emerald-800 ring-emerald-200",
};

function NextChip({ next }: { next: Next }) {
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-semibold ring-1 ${NEXT_STYLE[next]}`}>{NEXT_LABEL[next]}</span>;
}

/** The 7 steps as dots, the current one filled. */
function Steps({ phase }: { phase: number }) {
  return (
    <span className="flex items-center gap-1" aria-label={`${phase + 1}/7 단계`}>
      {PHASES.map((ph, i) => (
        <span
          key={ph.key}
          title={ph.label}
          className={`h-2 w-4 rounded-full ${i < phase ? "bg-teal-600" : i === phase ? "bg-teal-600 ring-2 ring-teal-200" : "bg-stone-200"}`}
        />
      ))}
    </span>
  );
}

const money = (c: number | null) => (c === null ? "결제 전" : c === 0 ? "결제함" : `$${(c / 100).toFixed(0)} 결제`);

function Customer({ r }: { r: BoardRow }) {
  return (
    <span className="min-w-0">
      <span className="font-semibold">{r.who}</span>
      {r.phone && <span className="ml-2 whitespace-nowrap text-sm text-stone-500">{r.phone}</span>}
    </span>
  );
}

async function Board() {
  after(checkMacAlive); // Tim 2026-12-12: alert Tim's phone when the Mac worker has stopped
  const [{ rows, timTodo }, texts, templates, newcomers, channel] = await Promise.all([
    adminBoard(),
    dueTexts(),
    db.guideTemplate.findMany({ where: { status: "active" }, orderBy: { name: "asc" } }),
    newCustomers(),
    channelVideos(),
  ]);
  const now = rows.filter((r) => r.kind === "now");
  const old = rows.filter((r) => r.kind === "old");
  const test = rows.filter((r) => r.kind === "test");
  const count = (n: Next) => now.filter((r) => r.next === n).length;
  const TURN: Record<Next, number> = { tim: 0, customer: 1, ai: 2, end: 3 };
  const going = now.filter((r) => r.next !== "end").sort((a, b) => TURN[a.next] - TURN[b.next] || a.since.getTime() - b.since.getTime());
  const ended = now.filter((r) => r.next === "end");
  const todoCount = texts.length + timTodo.length;

  return (
    <div className="space-y-8">
      {/* Tim 2026-12-11: "관리자 페이지가 너무 복잡해요 … 해야 할 일이 바로 보이도록" — the to-do list first,
          then one list of the stories going on (Tim's turn first), the rest folded */}
      <section id="todo" className="space-y-3">
        <h1 className="text-2xl font-bold">✋ 지금 할 일 {todoCount ? `${todoCount}개` : ""}</h1>
        {todoCount === 0 && <p className="rounded-2xl bg-emerald-50 p-4 text-lg font-semibold text-emerald-900 ring-1 ring-emerald-200">지금은 할 일이 없어요 👍</p>}
        <TextTodos inBoard />
        {timTodo.length > 0 && (
          <ol className="space-y-2">
            {timTodo.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/admin/projects/${r.id}`}
                  className={`flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl p-4 ring-2 hover:bg-amber-50 ${r.todo ? "bg-white ring-amber-300" : "bg-stone-50 ring-stone-300"}`}
                >
                  <span className="w-full text-lg font-bold md:w-auto md:flex-1">
                    {r.todo ?? `⚠️ AI 작업이 ${agoText(r.since).replace("째", "")} 넘게 그대로예요 — 열어서 확인`}
                  </span>
                  <span className="font-mono font-bold">{r.code}</span>
                  <Customer r={r} />
                  <span className="text-sm font-semibold text-amber-800">{agoText(r.since)}</span>
                  <span className="rounded-lg bg-teal-700 px-3 py-1 text-sm font-semibold text-white">열기 →</span>
                  {r.note && <span className="w-full text-sm font-semibold text-stone-800">{r.note}</span>}
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section>
        <h2 className="mb-1 text-xl font-bold">진행 중인 이야기 {going.length}개</h2>
        <p className="mb-3 text-sm text-stone-500">
          고객 차례 {count("customer")} · AI가 하는 중 {count("ai")} — Tim이 할 것은 위 목록에만 나와요.
        </p>
        {going.length ? <StoryTable list={going} /> : <p className="text-stone-500">아직 없어요.</p>}
      </section>

      <NewCustomers list={newcomers} />

      {/* Tim 2026-12-16: the customers said yes on the finished video's page */}
      {channel.length > 0 && (
        <section>
          <h2 className="mb-1 text-xl font-bold">채널에 올려도 되는 영상 {channel.length}개</h2>
          <p className="mb-3 text-sm text-stone-500">고객이 SayAndKeep YouTube 채널에 올려도 된다고 허락했어요. 허락을 거두면 여기서 빠지고 알림이 와요.</p>
          <ul className="space-y-2">
            {channel.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
                <Link href={`/admin/projects/${v.id}`} className="font-mono font-bold underline">{v.code}</Link>
                <span className="flex-1 font-semibold">{v.topic ?? "영상"}</span>
                <span className="text-sm text-stone-500">{v.at.toLocaleDateString("ko-KR", { timeZone: "America/New_York", month: "long", day: "numeric" })} 허락</span>
                <a href={`/api/file/video/${v.id}?dl=1`} className="rounded-lg bg-teal-700 px-3 py-1 text-sm font-semibold text-white">영상 받기</a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {ended.length > 0 && (
        <details className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <summary className="cursor-pointer font-semibold">끝난 이야기 {ended.length}개</summary>
          <div className="mt-3">
            <StoryTable list={ended} />
          </div>
        </details>
      )}

      {/* 4. 접어 둔 것 */}
      {old.length > 0 && (
        <details className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <summary className="cursor-pointer font-semibold">예전 방식(v9 · v1)으로 만든 이야기 {old.length}개</summary>
          <div className="mt-3">
            <StoryTable list={old} showTodo />
          </div>
        </details>
      )}
      {test.length > 0 && (
        <details className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <summary className="cursor-pointer font-semibold">시험 데이터 (TF…) {test.length}개</summary>
          <div className="mt-3">
            <StoryTable list={test} showTodo />
          </div>
        </details>
      )}
      <details className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <summary className="cursor-pointer font-semibold">Tim이 링크로 새 이야기 만들기</summary>
        <p className="mt-2 text-sm text-stone-500">고객은 보통 첫 화면에서 직접 시작해요. 링크를 직접 만들어 보낼 때만 쓰세요.</p>
        <div className="mt-3 max-w-md">
          <CreateProjectForm action={createProject} templates={templates.map((t) => ({ id: t.id, name: t.name, version: t.version }))} />
        </div>
      </details>
    </div>
  );
}

function StoryTable({ list, showTodo = false }: { list: BoardRow[]; showTodo?: boolean }) {
  return (
    <ul className="divide-y divide-stone-200 rounded-2xl bg-white ring-1 ring-stone-200">
      {list.map((r) => (
        <li key={r.id}>
          <Link
            href={`/admin/projects/${r.id}`}
            className="grid items-center gap-x-4 gap-y-1 p-3 hover:bg-stone-50 md:grid-cols-[4.5rem_minmax(9rem,1fr)_minmax(10rem,1.4fr)_minmax(12rem,1.6fr)_auto_5rem]"
          >
            <span className="font-mono font-bold">{r.code}</span>
            <Customer r={r} />
            <span className="truncate text-stone-600" title={r.topic}>
              {r.topic || <i className="text-stone-400">주제 아직</i>}
            </span>
            <span className="text-sm">
              {r.phase >= 0 && <Steps phase={r.phase} />}
              <span className="mt-1 block">{r.label}</span>
              {showTodo && r.todo && <span className="block font-semibold text-amber-800">→ {r.todo}</span>}
              {r.stuck && <span className="block font-semibold text-amber-800">⚠️ 오래 그대로예요</span>}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <NextChip next={r.next} />
              <span className="text-xs text-stone-500">{money(r.paidCents)}</span>
            </span>
            <span className="text-sm text-stone-500 md:text-right">{agoText(r.since)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// Tim 2026-12-14: the site is open to everyone — show who signed up, even those who never started a story.
const NEW_DAYS = 14;

async function newCustomers() {
  await connection(); // Date.now() below: at request time, never while the page is prepared ahead
  const since = new Date(Date.now() - NEW_DAYS * 24 * 60 * 60 * 1000);
  return db.account.findMany({
    where: { createdAt: { gt: since } },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      phone: true,
      name: true,
      pilotFree: true,
      isTest: true,
      lastLoginAt: true,
      createdAt: true,
      projects: { select: { id: true, code: true }, orderBy: { createdAt: "asc" } },
      payments: { where: { status: "paid" }, select: { amountCents: true } },
    },
  });
}

type Newcomer = Awaited<ReturnType<typeof newCustomers>>[number];

function newcomerStep(a: Newcomer) {
  if (a.projects.length) return { text: `이야기 ${a.projects.length}개`, style: "bg-emerald-50 text-emerald-800 ring-emerald-200" };
  if (a.lastLoginAt) return { text: "로그인만 함", style: "bg-sky-50 text-sky-900 ring-sky-200" };
  return { text: "코드만 받음", style: "bg-stone-100 text-stone-600 ring-stone-200" };
}

function NewCustomers({ list }: { list: Newcomer[] }) {
  const started = list.filter((a) => a.projects.length).length;
  const loggedIn = list.filter((a) => a.lastLoginAt).length;
  return (
    <section>
      <h2 className="mb-1 text-xl font-bold">새 손님 (최근 {NEW_DAYS}일) {list.length}명</h2>
      <p className="mb-3 text-sm text-stone-500">
        전화번호를 넣은 사람 {list.length} · 로그인 {loggedIn} · 이야기 시작 {started} — 새로 온 순서예요. “시험”은 아침 보고의 손님 수에서 빠져요.
      </p>
      {list.length ? (
        <ul className="divide-y divide-stone-200 rounded-2xl bg-white ring-1 ring-stone-200">
          {list.map((a) => {
            const step = newcomerStep(a);
            const paid = a.payments.reduce((sum, p) => sum + p.amountCents, 0);
            return (
              <li key={a.id} className="grid items-center gap-x-4 gap-y-1 p-3 md:grid-cols-[6rem_minmax(10rem,1fr)_8rem_minmax(8rem,1fr)_6rem_9rem]">
                <span className="text-sm text-stone-500">{agoText(a.createdAt).replace("째", " 전")}</span>
                <span className="min-w-0">
                  <span className="font-semibold">{a.name || <i className="font-normal text-stone-400">이름 아직</i>}</span>
                  <span className="ml-2 whitespace-nowrap text-sm text-stone-500">{a.phone}</span>
                  {a.pilotFree && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">초대</span>}
                </span>
                <span>
                  <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-semibold ring-1 ${step.style}`}>{step.text}</span>
                </span>
                <span className="flex flex-wrap gap-2">
                  {a.projects.map((p) => (
                    <Link key={p.id} href={`/admin/projects/${p.id}`} className="link font-mono font-bold">
                      {p.code}
                    </Link>
                  ))}
                </span>
                <span className="text-sm text-stone-500 md:text-right">
                  {paid ? `$${(paid / 100).toFixed(0)} 결제` : "—"}
                </span>
                <span className="md:text-right">
                  <TestMark id={a.id} isTest={a.isTest} />
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-stone-500">아직 없어요.</p>
      )}
    </section>
  );
}
