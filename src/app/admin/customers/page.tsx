import { Suspense } from "react";
import { CreateProjectForm } from "@/components/AdminForms";
import AdminShell from "@/components/AdminShell";
import Invites from "@/components/admin/Invites";
import NewCustomers from "@/components/admin/NewCustomers";
import { AreaTodos, FOLD, FOLD_NAME, Later } from "@/components/admin/Todos";
import { adminTodos } from "@/lib/adminTodo";
import { db } from "@/lib/db";
import { createProject } from "../actions";

/** 고객: texts to send, who is new, the invite links. */
export default function CustomersPage() {
  return (
    <Suspense fallback={<p className="p-10 text-center text-stone-500">여는 중…</p>}>
      <AdminShell area="customer">
        <Customers />
      </AdminShell>
    </Suspense>
  );
}

async function Customers() {
  const [t, templates] = await Promise.all([
    adminTodos(),
    db.guideTemplate.findMany({ where: { status: "active" }, orderBy: { name: "asc" } }),
  ]);
  return (
    <div className="space-y-8">
      <AreaTodos area="customer" t={t} />
      <NewCustomers />
      <Invites />
      <details className={FOLD}>
        <summary className={FOLD_NAME}>Tim이 링크로 새 이야기 만들기</summary>
        <p className="mt-2 text-stone-600">고객은 보통 첫 화면에서 직접 시작해요. 링크를 직접 만들어 보낼 때만 쓰세요.</p>
        <div className="mt-3 max-w-md">
          <CreateProjectForm action={createProject} templates={templates.map((x) => ({ id: x.id, name: x.name, version: x.version }))} />
        </div>
      </details>
      <Later items={["도움 메일 문의 기록", "답장 초안 모아 보기"]} />
    </div>
  );
}
