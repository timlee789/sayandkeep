import { after } from "next/server";
import { Suspense } from "react";
import AdminShell from "@/components/AdminShell";
import { AreaTodos, Later } from "@/components/admin/Todos";
import { adminTodos, siteRows, type SiteRow } from "@/lib/adminTodo";
import { checkMacAlive } from "@/lib/notify";

/** 사이트: is the Mac working (lib/workerBeat: the worker writes to the DB while it is awake). */
export default function SitePage() {
  return (
    <Suspense fallback={<p className="p-10 text-center text-stone-500">여는 중…</p>}>
      <AdminShell area="site">
        <Site />
      </AdminShell>
    </Suspense>
  );
}

const STATE: Record<SiteRow["state"], { mark: string; style: string }> = {
  ok: { mark: "정상", style: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  down: { mark: "멈춤", style: "bg-amber-100 text-amber-900 ring-amber-300" },
  unknown: { mark: "모름", style: "bg-stone-100 text-stone-700 ring-stone-300" },
};

async function Site() {
  after(checkMacAlive);
  const t = await adminTodos();
  return (
    <div className="space-y-8">
      <AreaTodos area="site" t={t} />
      {t.mac.length > 0 && (
        <section>
          <h2 className="mb-1 text-xl font-bold">이렇게 해 주세요</h2>
          <p>Mac이 켜져 있는지 먼저 봐 주세요. 켜져 있으면 Claude 앱에서 “SayAndKeep 일꾼 봐 줘”라고 해 주세요.</p>
        </section>
      )}
      <section>
        <h2 className="mb-1 text-xl font-bold">지금 상태</h2>
        <p className="mb-3 text-stone-600">이 화면을 연 때의 상태예요. 다시 보려면 화면을 새로 고치세요.</p>
        <ul className="divide-y divide-stone-200 rounded-2xl bg-white ring-1 ring-stone-200">
          {siteRows(t.macState).map((r) => (
            <li key={r.name} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4">
              <b className="w-full md:w-52">{r.name}</b>
              <span className={`rounded-full px-3 py-0.5 font-semibold ring-1 ${STATE[r.state].style}`}>{STATE[r.state].mark}</span>
              <span className="min-w-0 flex-1">{r.text}</span>
            </li>
          ))}
        </ul>
      </section>
      <Later items={["그림 PC가 켜져 있는지 (위의 두 가지가 정상이어도 PC는 꺼져 있을 수 있어요)", "사이트 오류", "AI 직원이 지금 하는 일"]} />
    </div>
  );
}
