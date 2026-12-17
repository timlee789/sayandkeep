import { Suspense } from "react";
import AdminShell from "@/components/AdminShell";
import { Later } from "@/components/admin/Todos";

/** 마케팅: begins after the first five beta customers. */
export default function MarketingPage() {
  return (
    <Suspense fallback={<p className="p-10 text-center text-stone-500">여는 중…</p>}>
      <AdminShell area="marketing">
        <Marketing />
      </AdminShell>
    </Suspense>
  );
}

function Marketing() {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold">마케팅</h1>
      <Later items={[]} note="베타 첫 5명 뒤에 시작해요." />
    </div>
  );
}
