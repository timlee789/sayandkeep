import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import AdminShell from "@/components/AdminShell";

export default function TemplatesPage() {
  return (
    <Suspense fallback={<p className="p-10 text-center text-stone-500">여는 중…</p>}>
      <AdminShell area="make" narrow>
        <List />
      </AdminShell>
    </Suspense>
  );
}

async function List() {
  const templates = await db.guideTemplate.findMany({
    where: { status: "active" },
    orderBy: { name: "asc" },
  });
  return (
    <div>
      <div className="mb-3 flex items-center">
        <h1 className="text-xl font-bold">이야기 안내 틀</h1>
        <Link href="/admin/templates/new" className="ml-auto rounded-xl bg-teal-700 px-4 py-2 font-bold text-white">
          새 틀 만들기
        </Link>
      </div>
      <p className="mb-4 text-stone-500">
        케이스 종류별 기본 안내입니다. 고치면 새 버전이 되고 다음 고객부터 적용됩니다. 진행 중인 고객은
        바뀌지 않습니다.
      </p>
      <ul className="divide-y divide-stone-200 rounded-2xl bg-white ring-1 ring-stone-200">
        {templates.map((t) => (
          <li key={t.id}>
            <Link href={`/admin/templates/${t.id}`} className="flex items-center gap-4 p-4 hover:bg-stone-50">
              <span className="flex-1 font-semibold">{t.name}</span>
              <span className="font-mono text-sm text-stone-500">{t.caseType}</span>
              <span className="rounded-full bg-stone-100 px-3 py-1 text-sm font-semibold">v{t.version}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
