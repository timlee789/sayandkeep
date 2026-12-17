import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { logout } from "@/app/admin/actions";
import { isAdmin } from "@/lib/access";
import { adminTodos, AREAS, type Area } from "@/lib/adminTodo";

type Tab = "todo" | Area;

/** Wraps every admin screen: checks the login, then draws the top bar. area: the place this screen belongs to. */
export default async function AdminShell({ area, children, narrow = false }: { area: Tab; children: React.ReactNode; narrow?: boolean }) {
  if (!(await isAdmin())) redirect("/admin/login");
  return (
    <div className="mx-auto w-full max-w-6xl flex-1 px-5 py-5 text-base break-keep">
      <div className="mb-2 flex flex-wrap items-center gap-x-5 gap-y-1">
        <span className="mr-auto text-lg font-bold text-teal-800">SayAndKeep 관리</span>
        <Link href="/" className="text-stone-600 hover:underline">손님 화면 보기</Link>
        <form action={logout}>
          <button className="text-stone-600 hover:underline">나가기</button>
        </form>
      </div>
      <nav aria-label="관리 칸" className="mb-6 grid grid-cols-3 border-b-2 border-stone-200 text-center text-lg font-semibold md:grid-cols-6">
        {[{ key: "todo" as Tab, label: "할 일", href: "/admin" }, ...AREAS].map((t) => (
          <Link
            key={t.key}
            href={t.href}
            aria-current={t.key === area ? "page" : undefined}
            className={`-mb-0.5 border-b-4 px-1 py-2.5 hover:bg-stone-100 ${t.key === area ? "border-teal-700 text-teal-800" : "border-transparent text-stone-600"}`}
          >
            {t.label}
            {/* the numbers come when they are counted: no screen waits for them */}
            <Suspense fallback={null}>
              <Count tab={t.key} />
            </Suspense>
          </Link>
        ))}
      </nav>
      <div className={narrow ? "mx-auto max-w-4xl" : ""}>{children}</div>
    </div>
  );
}

async function Count({ tab }: { tab: Tab }) {
  // a story page must open even when the counting fails: unknown is "?", never "nothing to do"
  const t = await adminTodos().catch(() => null);
  const n = !t ? "?" : tab === "todo" ? t.total : t.count[tab];
  if (!n) return null;
  return (
    <span aria-label={n === "?" ? "할 일 수 확인 안 됨" : `할 일 ${n}개`} className="ml-1.5 rounded-full bg-amber-100 px-2 text-base text-amber-900 ring-1 ring-amber-300">
      {n}
    </span>
  );
}
