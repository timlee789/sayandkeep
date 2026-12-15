import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { Opening, Shell } from "@/components/v9/Shell";
import { currentAccountOnce } from "@/lib/customer";
import { db } from "@/lib/db";
import { KEEP, KEPT } from "@/lib/keep/rules";
import { EditText } from "@/app/p/[token]/v9/EditText";
import { editKeep } from "../../actions";
import { serviceTag } from "@/lib/services";

/** 글 고치기: the kept words in the same box as before. Saving makes a new version and a new PDF. */
async function EditInner({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = await currentAccountOnce();
  if (!a) redirect("/start");
  const p = await db.project.findFirst({ where: { id, accountId: a.id, service: KEEP, hiddenAt: null, status: KEPT }, select: { id: true } });
  if (!p) notFound();
  const draft = await db.draft.findFirst({ where: { projectId: id, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } });
  if (!draft) notFound();
  return (
    <Shell who="글 고치기" back="/keep" service={serviceTag({ service: KEEP })}>
      <h1>글 고치기</h1>
      <EditText
        title={draft.title.trim() || "나의 이야기"}
        initial={draft.paragraphs.map((x) => x.text).join("\n\n")}
        choices={[{ label: "고친 글 저장", action: editKeep.bind(null, id), primary: true }]}
      />
    </Shell>
  );
}

export default function EditKeep({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Opening />}>
      <EditInner params={params} />
    </Suspense>
  );
}
