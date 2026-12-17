import { Suspense } from "react";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import AdminShell from "@/components/AdminShell";
import GuideFields from "@/components/GuideFields";
import { DEFAULT_CARDS, DEFAULT_OPENING, DEFAULT_SCOPE_PROMPTS } from "@/lib/scope";
import { saveTemplate } from "../../actions";

export default function TemplatePage({ params }: PageProps<"/admin/templates/[id]">) {
  return (
    <Suspense fallback={<p className="p-10 text-center text-stone-500">여는 중…</p>}>
      <AdminShell area="make" narrow>
        <Edit params={params} />
      </AdminShell>
    </Suspense>
  );
}

async function Edit({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const isNew = id === "new";
  const template = isNew ? null : await db.guideTemplate.findUnique({ where: { id } });
  if (!isNew && !template) notFound();
  const guide = template ?? {
    opening: DEFAULT_OPENING,
    scopePrompts: DEFAULT_SCOPE_PROMPTS,
    cards: DEFAULT_CARDS,
    groupingHint: "",
    tone: "",
    showHint: "",
  };
  return (
    <form action={saveTemplate.bind(null, template?.id ?? null)} className="card space-y-5">
      <h1 className="text-xl font-bold">
        {isNew ? "새 이야기 안내 틀" : `${template!.name} (v${template!.version})`}
      </h1>
      <label className="block">
        <span className="font-semibold">틀 이름</span>
        <input name="name" defaultValue={template?.name} required className="field mt-1" placeholder="예: 이민 이야기" />
      </label>
      {isNew && (
        <label className="block">
          <span className="font-semibold">케이스 기호</span>
          <span className="ml-2 text-stone-500">영문 소문자 (예: immigration)</span>
          <input name="caseType" required pattern="[a-z0-9_-]+" className="field mt-1" />
        </label>
      )}
      <GuideFields guide={guide} />
      <button className="rounded-xl bg-teal-700 px-4 py-2.5 font-bold text-white">
        {isNew ? "틀 만들기" : "새 버전으로 저장"}
      </button>
    </form>
  );
}
