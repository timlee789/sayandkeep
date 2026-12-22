import { db } from "@/lib/db";
import { LOOKS, isLook, type CharacterMeta } from "@/lib/look";
import { PHOTO_KEEP_DAYS } from "@/lib/hours";
import { REMIND_AFTER_DAYS, autoApproveAt, videoSentAt } from "@/lib/autoApprove";
import { deleteLookPhotoNow, rewriteCharacter, saveCharacter } from "@/app/admin/actions";

const when = (d: Date | null) => (d ? d.toLocaleString("ko-KR", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "short" }) : "—");

/** Admin, design v4: what the customer chose (A4s · A5 · A7) and the character card Tim checks in T1. */
export default async function LookPanel({ projectId }: { projectId: string }) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const photo = p.lookPhotoId ? await db.showing.findUnique({ where: { id: p.lookPhotoId } }) : null;
  const meta = (p.characterMeta as CharacterMeta | null) ?? null;
  const job = await db.job.findFirst({ where: { projectId, type: "character" }, orderBy: { createdAt: "desc" } });
  const sent = p.status === "video_customer_review" ? await videoSentAt(projectId) : null;
  const remindDue = sent ? await db.event.findFirst({ where: { projectId, type: "auto_approve_reminder_due", createdAt: { gt: sent } } }) : null;
  const autoDone = await db.event.findFirst({ where: { projectId, type: "video_approved" }, orderBy: { createdAt: "desc" } });
  const refused = await db.event.findFirst({ where: { projectId, type: { in: ["look_photo_delete_refused", "look_photo_delete_failed"] } }, orderBy: { createdAt: "desc" } });
  const copies = p.lookPhotoGoneAt ? await db.event.findFirst({ where: { projectId, type: "photo_copies_deleted", createdAt: { gte: p.lookPhotoGoneAt } } }) : null;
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
      {sent && (
        <p className={`text-sm ${remindDue ? "rounded-lg bg-amber-50 p-2 font-semibold text-amber-900 ring-1 ring-amber-200" : "text-stone-600"}`}>
          영상 보냄 {when(sent)} → 답이 없으면 {when(autoApproveAt(sent))}에 자동 승인(Mac 일꾼).{" "}
          {remindDue ? "📱 문자 보낼 차례: “영상 보셨나요? 고칠 곳이 없으시면 그대로 마무리할게요.” (문자 서비스가 없어 Tim이 직접)" : `${REMIND_AFTER_DAYS}일째에 문자 알림 차례가 떠요.`}
        </p>
      )}
      {(autoDone?.detail as { auto?: boolean } | null)?.auto && <p className="text-sm text-stone-600">고객 답이 없어 {when(autoDone!.createdAt)}에 자동 승인했어요.</p>}
      <div className="flex flex-wrap items-start gap-4">
        {p.lookPhotoGoneAt ? (
          <div className="max-w-96 rounded-xl bg-stone-50 p-3 text-sm ring-1 ring-stone-200">
            <p className="font-semibold">사진 지움 · {when(p.lookPhotoGoneAt)}</p>
            <p className="text-xs text-stone-500">{copies ? "Work·PC 사본도 지움(PC는 켜져 있을 때 처리)" : "Work·PC 사본은 Mac 일꾼이 지울 차례"}</p>
          </div>
        ) : photo ? (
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
      <div className="flex flex-wrap items-center gap-4">
        <form action={rewriteCharacter.bind(null, projectId)}>
          <button className="rounded-lg bg-stone-100 px-3 py-1 text-sm font-semibold ring-1 ring-stone-300">AI로 카드 다시 쓰기</button>
        </form>
        {photo && (
          <form action={deleteLookPhotoNow.bind(null, projectId)} className="flex items-center gap-2 text-sm">
            <label className="flex items-center gap-1">
              <input type="checkbox" name="sure" required /> 되돌릴 수 없어요
            </label>
            <button className="rounded-lg bg-red-50 px-3 py-1 font-semibold text-red-800 ring-1 ring-red-200">사진 지금 지우기</button>
          </form>
        )}
      </div>
      {refused && !p.lookPhotoGoneAt && (
        <p className="text-xs text-red-700">
          사진을 못 지웠어요({when(refused.createdAt)}): {(refused.detail as { reason?: string; error?: string } | null)?.reason === "busy" ? "그림이나 영상을 만드는 중이에요. 끝난 뒤 다시 눌러 주세요." : ((refused.detail as { error?: string; reason?: string } | null)?.error ?? (refused.detail as { reason?: string } | null)?.reason ?? "")}
        </p>
      )}
      <p className="text-xs text-stone-500">
        얼굴 고치기(Qwen Edit 빠른 모드)는 사진이 있고 장면표에서 “얼굴 크게”인 장면에만 해요. 손님 사진(얼굴·배경·사진 넣기)은 완성 문자를 보낸 지 {PHOTO_KEEP_DAYS}일 뒤 Mac 일꾼이 저절로 지워요(사이트 저장소, Work·백업·PC 사본). 고치는 중이면 다시 완성된 때부터 세요. [사진 지금 지우기]는 얼굴 사진만 바로 지워요. 캐릭터 카드(글)와 완성된 그림은 남아요.
      </p>
    </section>
  );
}
