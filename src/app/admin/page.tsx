import { statusLabel } from "@/lib/status";
import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import AdminShell from "@/components/AdminShell";
import { CreateProjectForm } from "@/components/AdminForms";
import { createProject } from "./actions";


export default function AdminHome() {
  return (
    <Suspense fallback={<p className="p-10 text-center text-stone-500">여는 중…</p>}>
      <AdminShell>
        <Projects />
      </AdminShell>
    </Suspense>
  );
}

async function Projects() {
  const [projects, templates] = await Promise.all([
    db.project.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        participants: { where: { role: "subject" } },
        _count: { select: { tellings: true, showings: true } },
      },
    }),
    db.guideTemplate.findMany({ where: { status: "active" }, orderBy: { name: "asc" } }),
  ]);
  return (
    <div className="grid gap-8 md:grid-cols-[1fr_20rem]">
      <section>
        <h1 className="mb-3 text-xl font-bold">이야기 목록</h1>
        {projects.length === 0 && <p className="text-stone-500">아직 없습니다. 오른쪽에서 만들어 보세요.</p>}
        <ul className="divide-y divide-stone-200 rounded-2xl bg-white ring-1 ring-stone-200">
          {projects.map((p) => (
            <li key={p.id}>
              <Link href={`/admin/projects/${p.id}`} className="flex items-center gap-4 p-4 hover:bg-stone-50">
                <span className="font-mono font-bold">{p.code}</span>
                <span className="flex-1">{p.participants[0]?.name}</span>
                <span className="text-stone-500">
                  이야기 {p._count.tellings} · 자료 {p._count.showings}
                </span>
                <span className="rounded-full bg-stone-100 px-3 py-1 text-sm font-semibold">
                  {p.stage}단계 · {statusLabel(p.status)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <aside className="card h-fit">
        <h2 className="mb-3 text-lg font-bold">새 이야기</h2>
        <CreateProjectForm
          action={createProject}
          templates={templates.map((t) => ({ id: t.id, name: t.name, version: t.version }))}
        />
      </aside>
    </div>
  );
}
