import { after } from "next/server";
import { Suspense } from "react";
import AdminShell from "@/components/AdminShell";
import { AllTodos } from "@/components/admin/Todos";
import { adminTodos } from "@/lib/adminTodo";
import { checkMacAlive } from "@/lib/notify";

/** Tim 2026-12-17 (DEC-060): the first page is only what Tim has to do now. Everything else is in its place (lib/adminTodo).
 * The alerts on Tim's phone open this address. */
export default function AdminPage() {
  return (
    <Suspense fallback={<p className="p-10 text-center text-stone-500">여는 중…</p>}>
      <AdminShell area="todo">
        <Admin />
      </AdminShell>
    </Suspense>
  );
}

async function Admin() {
  after(checkMacAlive); // Tim 2026-12-12: alert Tim's phone when the Mac worker has stopped
  return <AllTodos t={await adminTodos()} />;
}
