import { minutesSince, PICTURE_HOURS, TEXT_LABEL, type dueTexts, type TextKind } from "@/lib/texts";
import { showPhone } from "@/lib/customer";
import { textSent } from "@/app/admin/actions";
import { CopyText } from "./TextCopy";

/**
 * Tim 2026-12-04: texts to send by hand until there is an SMS service. In the to-do list (할 일, 고객) and, for its own texts, on the story page: after [고객에게 보내기] the text waits there.
 * [문자 글 복사] makes a fresh link and copies the words; Tim sends it from his phone and presses [보냈어요].
 */
type Due = Awaited<ReturnType<typeof dueTexts>>;

export default function TextTodos({ due }: { due: Due }) {
  if (!due.length) return null;
  const ago = (d: Date) => {
    const m = minutesSince(d);
    return m < 60 ? `${m}분 전` : `${Math.round(m / 60)}시간 전`;
  };
  return (
    <section id="texts" className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-300">
      <h2 className="mb-2 text-lg font-bold text-amber-900">📱 문자 보내기 {due.length}개</h2>
      <ul className="space-y-3">
        {due.map((t) => (
          <li key={t.id} className="rounded-xl bg-white p-3 ring-1 ring-amber-200">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-mono font-bold">{t.project.code}</span>
              <span className="font-semibold">{TEXT_LABEL[t.kind as TextKind] ?? t.kind}</span>
              <span className="text-stone-600">{t.project.topic ?? ""}</span>
              <span className="ml-auto text-base text-stone-500">{ago(t.createdAt)}</span>
            </div>
            <p className="mt-1 text-lg font-bold">{t.project.account?.phone ? showPhone(t.project.account.phone) : "전화번호 없음 (Tim이 만든 링크)"}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <CopyText id={t.id} />
              <form action={textSent.bind(null, t.id)}>
                <button className="rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white">보냈어요</button>
              </form>
              <a href={`/admin/projects/${t.project.id}`} className="px-2 py-1.5 text-teal-800 underline">이야기 보기</a>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-base text-amber-900">[보냈어요]를 누른 때부터 {PICTURE_HOURS}시간(그림) · 3일(다르게 나왔어요)을 셉니다. &lsquo;그림 아직 안 보심&rsquo; 문자는 시간을 다시 세지 않아요. 누르지 않으면 목록에 생긴 때부터 셉니다.</p>
    </section>
  );
}
