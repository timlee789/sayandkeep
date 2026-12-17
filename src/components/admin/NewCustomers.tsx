import Link from "next/link";
import { connection } from "next/server";
import TestMark from "@/components/TestMark";
import { agoText } from "@/lib/adminBoard";
import { db } from "@/lib/db";

// Tim 2026-12-14: the site is open to everyone — show who signed up, even those who never started a story.
const NEW_DAYS = 14;

async function newCustomers() {
  await connection(); // Date.now() below: at request time, never while the page is prepared ahead
  const since = new Date(Date.now() - NEW_DAYS * 24 * 60 * 60 * 1000);
  return db.account.findMany({
    where: { createdAt: { gt: since } },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      phone: true,
      name: true,
      pilotFree: true,
      isTest: true,
      lastLoginAt: true,
      createdAt: true,
      projects: { select: { id: true, code: true }, orderBy: { createdAt: "asc" } },
      payments: { where: { status: "paid" }, select: { amountCents: true } },
    },
  });
}

type Newcomer = Awaited<ReturnType<typeof newCustomers>>[number];

function newcomerStep(a: Newcomer) {
  if (a.projects.length) return { text: `이야기 ${a.projects.length}개`, style: "bg-emerald-50 text-emerald-800 ring-emerald-200" };
  if (a.lastLoginAt) return { text: "로그인만 함", style: "bg-sky-50 text-sky-900 ring-sky-200" };
  return { text: "코드만 받음", style: "bg-stone-100 text-stone-600 ring-stone-200" };
}

export default async function NewCustomers() {
  const list = await newCustomers();
  const started = list.filter((a) => a.projects.length).length;
  const loggedIn = list.filter((a) => a.lastLoginAt).length;
  return (
    <section>
      <h2 className="mb-1 text-xl font-bold">새 손님 (최근 {NEW_DAYS}일) {list.length}명</h2>
      <p className="mb-3 text-base text-stone-500">
        전화번호를 넣은 사람 {list.length} · 로그인 {loggedIn} · 이야기 시작 {started} — 새로 온 순서예요. “시험”은 아침 보고의 손님 수에서 빠져요.
      </p>
      {list.length ? (
        <ul className="divide-y divide-stone-200 rounded-2xl bg-white ring-1 ring-stone-200">
          {list.map((a) => {
            const step = newcomerStep(a);
            const paid = a.payments.reduce((sum, p) => sum + p.amountCents, 0);
            return (
              <li key={a.id} className="grid items-center gap-x-4 gap-y-1 p-3 md:grid-cols-[6rem_minmax(10rem,1fr)_8rem_minmax(8rem,1fr)_6rem_9rem]">
                <span className="text-base text-stone-500">{agoText(a.createdAt).replace("째", " 전")}</span>
                <span className="min-w-0">
                  <span className="font-semibold">{a.name || <i className="font-normal text-stone-400">이름 아직</i>}</span>
                  <span className="ml-2 whitespace-nowrap text-base text-stone-500">{a.phone}</span>
                  {a.pilotFree && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-base font-semibold text-amber-800 ring-1 ring-amber-200">초대</span>}
                </span>
                <span>
                  <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-base font-semibold ring-1 ${step.style}`}>{step.text}</span>
                </span>
                <span className="flex flex-wrap gap-2">
                  {a.projects.map((p) => (
                    <Link key={p.id} href={`/admin/projects/${p.id}`} className="link font-mono font-bold">
                      {p.code}
                    </Link>
                  ))}
                </span>
                <span className="text-base text-stone-500 md:text-right">
                  {paid ? `$${(paid / 100).toFixed(0)} 결제` : "—"}
                </span>
                <span className="md:text-right">
                  <TestMark id={a.id} isTest={a.isTest} />
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-stone-500">아직 없어요.</p>
      )}
    </section>
  );
}
