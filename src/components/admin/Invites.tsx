import { headers } from "next/headers";
import { setInviteActive } from "@/app/admin/invites/actions";
import { InviteForm, CopyLink } from "@/components/InviteForm";
import TestMark from "@/components/TestMark";
import { FOLD, FOLD_NAME } from "@/components/admin/Todos";
import { showPhone } from "@/lib/customer";
import { db } from "@/lib/db";

/** Tim 2026-12-12: pilot customers' own links. Send one by text; opening it logs in. Everything is free for them. */
export default async function Invites() {
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const list = await db.invite.findMany({ orderBy: { createdAt: "desc" }, include: { account: { include: { _count: { select: { projects: true } } } } } });
  return (
    <section className="space-y-3">
      <header>
        <h2 className="mb-1 text-xl font-bold">초대 링크</h2>
        <p className="text-stone-500">
          이름과 전화번호를 넣으면 그분만의 링크가 생겨요. 문자로 보내 주세요. 링크를 열면 바로 들어가지고(1년 동안 그 폰에서 유지), 시범 고객은 모두 무료예요.
          링크가 다른 사람에게 갔으면 [끄기]를 누르고 새로 만드세요.
        </p>
      </header>
      <InviteForm />
      {list.length > 0 && (
        <details className={FOLD}>
          <summary className={FOLD_NAME}>만든 초대 링크 {list.length}개</summary>
          <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[880px] text-left text-base">
            <thead className="text-stone-500">
              <tr>
                <th className="py-2">이름</th>
                <th>전화</th>
                <th>링크</th>
                <th>연 횟수</th>
                <th>이야기</th>
                <th>보고에 세기</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {list.map((inv) => (
                <tr key={inv.id} className={`border-t ${inv.active ? "" : "text-stone-400 line-through"}`}>
                  <td className="py-2">{inv.name || inv.account.name || "—"}</td>
                  <td>{showPhone(inv.account.phone)}</td>
                  <td>{inv.active ? <CopyLink url={`${origin}/i/${inv.token}`} /> : "꺼짐"}</td>
                  <td>{inv.opens}{inv.openedAt ? ` (마지막 ${inv.openedAt.toLocaleDateString("ko-KR")})` : ""}</td>
                  <td>{inv.account._count.projects}</td>
                  <td>
                    <TestMark id={inv.accountId} isTest={inv.account.isTest} />
                  </td>
                  <td>
                    <form action={setInviteActive.bind(null, inv.id, !inv.active)}>
                      <button className="rounded border px-2 py-1 no-underline">{inv.active ? "끄기" : "다시 켜기"}</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </details>
      )}
      {!list.length && <p className="text-stone-500">아직 초대 링크가 없어요.</p>}
    </section>
  );
}
