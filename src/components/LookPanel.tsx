import { db } from "@/lib/db";
import { LOOKS, isLook, type CharacterMeta } from "@/lib/look";
import { rewriteCharacter, saveCharacter } from "@/app/admin/actions";

const when = (d: Date | null) => (d ? d.toLocaleString("ko-KR", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "short" }) : "—");

/** Admin, design v4: what the customer chose (A4s · A5 · A7) and the character card Tim checks in T1. */
export default async function LookPanel({ projectId }: { projectId: string }) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const photo = p.lookPhotoId ? await db.showing.findUnique({ where: { id: p.lookPhotoId } }) : null;
  const meta = (p.characterMeta as CharacterMeta | null) ?? null;
  const job = await db.job.findFirst({ where: { projectId, type: "character" }, orderBy: { createdAt: "desc" } });
  return (
    <section className="card space-y-3">
      <h2 className="text-lg font-bold">그림체 · 주인공 (v4)</h2>
      <div className="flex flex-wrap gap-6 text-sm">
        <p>
          <span className="text-stone-500">그림체:</span> <b>{isLook(p.look) ? LOOKS[p.look].label : "아직"}</b>
        </p>
        <p>
          <span className="text-stone-500">닮음 안내 체크:</span> {when(p.likenessOkAt)}
        </p>
        <p>
          <span className="text-stone-500">잠금(이대로 만들어 주세요):</span> {when(p.lockedAt)}
        </p>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/file/showing/${photo.id}`} alt="주인공 사진" className="h-40 w-40 rounded-xl object-cover ring-1 ring-stone-200" />
        ) : (
          <div className="max-w-96 rounded-xl bg-stone-50 p-3 text-sm ring-1 ring-stone-200">
            <p className="text-xs text-stone-500">사진 없음 — 고객이 말한 모습</p>
            <p>{p.lookWords ?? "아직"}</p>
          </div>
        )}
        <form action={saveCharacter.bind(null, projectId)} className="flex min-w-80 flex-1 flex-col gap-2">
          <label>
            <span className="text-xs text-stone-500">캐릭터 카드 (모든 인물 장면에 그대로 들어감, 영어 한 줄)</span>
            <textarea name="character" defaultValue={p.character ?? ""} rows={4} className="field" placeholder={job?.status === "failed" ? `AI가 쓰지 못함: ${job.error ?? ""}` : "AI가 쓰는 중이거나 아직 없음"} />
          </label>
          <div className="grid gap-2 sm:grid-cols-3">
            <label>
              <span className="text-xs text-stone-500">나이 (얼굴 고치기 지시문)</span>
              <input name="age" type="number" min={1} defaultValue={meta?.age ?? ""} className="field" />
            </label>
            <label>
              <span className="text-xs text-stone-500">성별</span>
              <select name="gender" defaultValue={meta?.gender ?? "man"} className="field">
                <option value="man">남</option>
                <option value="woman">여</option>
              </select>
            </label>
            <label>
              <span className="text-xs text-stone-500">머리색 (영어, 꼭 쓰기)</span>
              <input name="hair" defaultValue={meta?.hair ?? ""} className="field" placeholder="black hair with a few gray strands" />
            </label>
          </div>
          <button className="self-start rounded-lg bg-stone-100 px-3 py-1 text-sm font-semibold ring-1 ring-stone-300">카드 저장</button>
        </form>
      </div>
      <form action={rewriteCharacter.bind(null, projectId)}>
        <button className="rounded-lg bg-stone-100 px-3 py-1 text-sm font-semibold ring-1 ring-stone-300">AI로 카드 다시 쓰기</button>
      </form>
      <p className="text-xs text-stone-500">
        얼굴 고치기(Qwen Edit 빠른 모드)는 사진이 있고 장면표에서 “얼굴 크게”인 장면에만 해요. 사진은 영상 승인 뒤 지우기로 했어요(Claude 제안, Tim 확인 전 — 자동 삭제는 아직 없음).
      </p>
    </section>
  );
}
