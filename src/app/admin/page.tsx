import { after } from "next/server";
import { checkMacAlive } from "@/lib/notify";
import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import AdminShell from "@/components/AdminShell";
import TextTodos from "@/components/TextTodos";
import { CreateProjectForm } from "@/components/AdminForms";
import { adminBoard, agoText, NEXT_LABEL, PHASES, type BoardRow, type Next } from "@/lib/adminBoard";
import { dueTexts } from "@/lib/texts";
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
  const [{ rows, timTodo }, texts, templates] = await Promise.all([
    adminBoard(),
    dueTexts(),
    db.guideTemplate.findMany({ where: { status: "active" }, orderBy: { name: "asc" } }),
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
