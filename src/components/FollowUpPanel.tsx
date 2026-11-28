import { db } from "@/lib/db";
import { MAX_OPEN, MAX_ROUNDS } from "@/lib/check";
import { addFollowUp, dismissFollowUp, recheck } from "@/app/admin/actions";

const KIND: Record<string, string> = {
  scope: "범위",
  usage: "사진 사용 범위",
  sensitive: "민감한 이야기",
  thin: "내용이 적은 묶음",
  conflict: "말이 서로 다름",
  photo_note: "사진 설명",
  file: "파일 열기 실패",
  stt: "글로 옮기지 못함",
  tim: "Tim이 직접",
};
const STATUS: Record<string, string> = {
  open: "고객 답 기다림",
  answered: "답함",
  skipped: "모른다고 함",
  dismissed: "Tim이 뺌",
  exception: "Tim 확인 필요",
  withdrawn: "다음 점검으로 미룸",
};
const SOURCE: Record<string, string> = { code: "규칙", ai: "AI", tim: "Tim" };

/** Admin: stage 4 requests and Tim's exception list. */
export default async function FollowUpPanel({ projectId, stage }: { projectId: string; stage: number }) {
  const list = await db.followUp.findMany({ where: { projectId }, orderBy: [{ round: "asc" }, { createdAt: "asc" }] });
  if (stage < 4 && !list.length) return null;
  const exceptions = list.filter((f) => f.status === "exception");
  const open = list.filter((f) => f.status === "open");

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="text-lg font-bold">빠진 것 확인과 보완 요청 (4단계)</h2>
        <p className="text-sm text-stone-500">
          규칙(코드)과 AI가 찾고, 한 번에 {MAX_OPEN}개까지 고객에게 묻습니다. 같은 것을 두 번 물어도 안 되거나{" "}
          {MAX_ROUNDS}번째 점검이 지나면 아래 “Tim 확인 필요”로 옵니다.
        </p>
      </div>

      {exceptions.length > 0 && (
        <div className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
          <h3 className="font-bold text-amber-900">Tim 확인 필요 {exceptions.length}건</h3>
          <ul className="mt-2 space-y-2">
            {exceptions.map((f) => (
              <li key={f.id} className="flex flex-wrap items-start justify-between gap-2">
                <span>
                  <b>{KIND[f.kind] ?? f.kind}</b> · {f.text}
                </span>
                <form action={dismissFollowUp.bind(null, projectId, f.id)}>
                  <button className="rounded-lg bg-white px-3 py-1 text-sm font-semibold ring-1 ring-stone-300">처리함</button>
                </form>
              </li>
            ))}
          </ul>
        </div>
      )}

      {list.length > 0 ? (
        <table className="w-full text-left text-sm">
          <thead className="text-stone-500">
            <tr>
              <th className="py-1">회</th>
              <th>종류</th>
              <th>고객에게 보인 말</th>
              <th>상태 · 답</th>
              <th />
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200">
            {list
              .filter((f) => f.status !== "exception")
              .map((f) => (
                <tr key={f.id} className="align-top">
                  <td className="py-2">{f.round}</td>
                  <td className="py-2 pr-2">
                    {KIND[f.kind] ?? f.kind}
                    <span className="ml-1 text-xs text-stone-400">{SOURCE[f.source] ?? f.source}</span>
                  </td>
                  <td className="py-2 pr-2">{f.text}</td>
                  <td className="py-2 pr-2">
                    <span className="font-semibold">{STATUS[f.status] ?? f.status}</span>
                    {f.answer && <span className="block text-stone-600">{f.answer}</span>}
                  </td>
                  <td className="py-2">
                    {f.status === "open" && (
                      <form action={dismissFollowUp.bind(null, projectId, f.id)}>
                        <button className="rounded-lg bg-stone-100 px-2 py-1 text-xs font-semibold ring-1 ring-stone-300">
                          묻지 않기
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      ) : (
        <p className="text-stone-500">아직 점검하지 않았습니다.</p>
      )}

      <div className="flex flex-wrap items-start gap-4">
        <form action={recheck.bind(null, projectId)}>
          <button
            disabled={open.length > 0}
            className="rounded-xl bg-stone-100 px-4 py-2 font-semibold ring-1 ring-stone-300 disabled:opacity-40"
          >
            지금 다시 점검하기
          </button>
        </form>
        {stage >= 4 && (
          <form action={addFollowUp.bind(null, projectId)} className="flex min-w-72 flex-1 flex-col gap-2">
            <input name="text" required className="field" placeholder="고객에게 직접 물을 말 (한 문장)" aria-label="직접 물을 말" />
            <input name="choices" className="field" placeholder="빠른 답 (쉼표로 나눔, 선택)" aria-label="빠른 답" />
            <button className="self-start rounded-xl bg-teal-700 px-4 py-2 font-bold text-white">고객에게 묻기</button>
          </form>
        )}
      </div>
    </section>
  );
}
