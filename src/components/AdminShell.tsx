import Link from "next/link";
import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/access";
import { logout } from "@/app/admin/actions";
import TextTodos from "./TextTodos";

/** Wraps every admin screen: checks the login, then draws the top bar (and the texts to send, except on the home page, which shows them in Tim's to-do list). */
export default async function AdminShell({ children, wide = false, texts = true }: { children: React.ReactNode; wide?: boolean; texts?: boolean }) {
  if (!(await isAdmin())) redirect("/admin/login");
  return (
    <div className={`mx-auto w-full ${wide ? "max-w-6xl" : "max-w-4xl"} flex-1 px-5 py-6 text-base`}>
      <nav className="mb-6 flex items-center gap-5 border-b border-stone-200 pb-3">
        <span className="font-bold text-teal-800">SayAndKeep 관리</span>
        <Link href="/admin" className="hover:underline">이야기 목록</Link>
        <Link href="/admin/templates" className="hover:underline">이야기 안내 틀</Link>
        <Link href="/admin/invites" className="hover:underline">초대 링크</Link>
        <Link href="/admin/pilot" className="hover:underline">시범 숫자</Link>
        <Link href="/" className="hover:underline">첫 화면 · 시험하기</Link>
        <form action={logout} className="ml-auto">
          <button className="text-stone-500 hover:underline">나가기</button>
        </form>
      </nav>
      {texts && <TextTodos />}
      {children}
    </div>
  );
}
