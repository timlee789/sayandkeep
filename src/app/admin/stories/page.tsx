import Link from "next/link";
import { Suspense } from "react";
import AdminShell from "@/components/AdminShell";
import StoryTable from "@/components/admin/StoryTable";
import { AreaTodos, FOLD, FOLD_NAME } from "@/components/admin/Todos";
import type { Next } from "@/lib/adminBoard";
import { adminTodos } from "@/lib/adminTodo";

/** 제작: every story by step, whose turn it is and for how long. Old-way stories and test data are folded away. */
export default function StoriesPage() {
  return (
    <Suspense fallback={<p className="p-10 text-center text-stone-500">여는 중…</p>}>
      <AdminShell area="make">
        <Stories />
      </AdminShell>
    </Suspense>
  );
}

async function Stories() {
  const t = await adminTodos();
  const now = t.rows.filter((r) => r.kind === "now");
  const old = t.rows.filter((r) => r.kind === "old");
  const test = t.rows.filter((r) => r.kind === "test");
  const count = (n: Next) => now.filter((r) => r.next === n).length;
  const TURN: Record<Next, number> = { tim: 0, customer: 1, ai: 2, end: 3 };
  const going = now.filter((r) => r.next !== "end").sort((a, b) => TURN[a.next] - TURN[b.next] || a.since.getTime() - b.since.getTime());
  const ended = now.filter((r) => r.next === "end");
  return (
    <div className="space-y-8">
      <AreaTodos area="make" t={t} />

      <section>
        <h2 className="mb-1 text-xl font-bold">진행 중인 이야기 {going.length}개</h2>
        <p className="mb-3 text-stone-600">
          고객 차례 {count("customer")} · AI가 하는 중 {count("ai")}. Tim이 할 것은 “할 일”에 모두 나와요.
        </p>
        {going.length ? <StoryTable list={going} /> : <p className="text-stone-600">아직 없어요.</p>}
      </section>

      <div className="space-y-3">
        {ended.length > 0 && (
          <details className={FOLD}>
            <summary className={FOLD_NAME}>끝난 이야기 {ended.length}개</summary>
            <div className="mt-3">
              <StoryTable list={ended} />
            </div>
          </details>
        )}
        {old.length > 0 && (
          <details className={FOLD}>
            <summary className={FOLD_NAME}>예전 방식(v9 · v1)으로 만든 이야기 {old.length}개</summary>
            <div className="mt-3">
              <StoryTable list={old} showTodo />
            </div>
          </details>
        )}
        {test.length > 0 && (
          <details className={FOLD}>
            <summary className={FOLD_NAME}>시험 데이터 (TF…) {test.length}개</summary>
            <div className="mt-3">
              <StoryTable list={test} showTodo />
            </div>
          </details>
        )}
      </div>

      <section>
        <h2 className="mb-1 text-xl font-bold">이야기 안내 틀</h2>
        <p className="mb-2 text-stone-600">손님에게 보여 줄 질문과 안내 글이에요. 고치면 다음 손님부터 바뀌어요.</p>
        <Link href="/admin/templates" className="link">
          안내 틀 보기와 고치기
        </Link>
      </section>
    </div>
  );
}
