import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { isAdmin } from "@/lib/access";
import { STATUS, statusLabel } from "@/lib/status";
import { costAlertUsd, jobUsd } from "@/lib/cost";
import { login, openStoryHere, startTestStory } from "../admin/actions";
import { LoginForm } from "@/components/AdminForms";

/** Tim's test page (moved from the home page when the public home page came, DEC-017). Admins only. */
export default function TestPage() {
  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-5 py-12">
      <p className="text-lg font-semibold text-teal-800">SayAndKeep · 시험</p>
      <Suspense fallback={null}>
        <TestPanel />
      </Suspense>
    </main>
  );
}

const NEXT: Record<string, string> = {
  customer: "고객 차례",
  tim: "Tim 차례 (관리 화면)",
  wait: "기다리는 중",
};

/** Only for Tim: start a new story or open one as the customer, to try the whole flow. */
async function TestPanel() {
  if (!(await isAdmin())) {
    return (
      <section className="mt-10 space-y-3 rounded-3xl bg-amber-50 p-5 ring-1 ring-amber-200">
        <h2 className="text-2xl font-bold">시험하기 (운영자)</h2>
        <p className="text-stone-700">
          관리자 비밀번호를 넣으면 이 자리에 “새로 만들고 고객 화면 열기”와 이야기 목록이 나옵니다. 브라우저마다
          한 번씩 로그인해야 합니다 (12시간 유지).
        </p>
        <LoginForm action={login} next="/test" autoFocus={false} />
      </section>
    );
  }
  const projects = await db.project.findMany({
    orderBy: { createdAt: "desc" },
    include: { participants: { where: { role: "subject" } } },
  });
  // DEC-022: AI cost per story, and which passed the alert line
  const [jobs, alerts] = await Promise.all([
    db.job.findMany({ select: { projectId: true, model: true, inputTokens: true, outputTokens: true, audioSeconds: true } }),
    db.event.findMany({ where: { type: "cost_alert" }, select: { projectId: true } }),
  ]);
  const cost = new Map<string, number>();
  for (const j of jobs) cost.set(j.projectId, (cost.get(j.projectId) ?? 0) + jobUsd(j));
  const alerted = new Set(alerts.map((a) => a.projectId));

  return (
    <section className="mt-10 space-y-4 rounded-3xl bg-amber-50 p-5 ring-1 ring-amber-200">
      <div>
        <h2 className="text-2xl font-bold">시험하기 (Tim만 보임)</h2>
        <p className="mt-1 text-stone-700">
          고객 화면은 이 창에서 열립니다. 돌아오려면 뒤로 가기를 누르거나 주소창에 localhost:3210/test를 다시
          치세요. 녹음은 앱의 미리보기 창에서 안 되니 Chrome이나 Safari에서 여세요.
        </p>
      </div>

      <form action={startTestStory} className="card space-y-3">
        <p className="text-lg font-bold">새 이야기로 1단계부터</p>
        <input name="name" className="field" placeholder="부를 이름 (예: 김영자)" aria-label="부를 이름" />
        <button className="btn-primary w-full">새로 만들고 고객 화면 열기</button>
      </form>

      <div className="card space-y-1 text-stone-700">
        <p className="text-lg font-bold text-stone-900">흐름에서 Tim이 할 일</p>
        <p>• 1단계가 끝나면 기획서가 만들어지고 “기획서 Tim 확인 대기”가 됩니다. 관리 화면에서 “고객에게 보내기”를 누르세요.</p>
        <p>• 4단계에서 “Tim 확인 필요”에 올라온 것은 관리 화면에서 처리합니다.</p>
        <p>• 초안이 나오면 “초안 Tim 확인 대기”가 됩니다. 관리 화면의 “초안”에서 읽고 고친 뒤 “고객에게 보내기”를 누르세요. 고객 의견 중 새 이야기나 방향 바꾸기는 Tim이 정합니다.</p>
        <p>• 영상을 원하는 고객은 글을 확정하면 시나리오가 만들어지고 “시나리오 Tim 확인 대기”가 됩니다. 관리 화면의 “영상 시나리오”에서 보내기. 고객이 시나리오를 확정하면 7단계에서 장면마다 방법을 고르고, Tim이 “장면 계획”을 확인한 뒤 결제를 받으면 “결제 받음 표시”를 누릅니다. 8단계에서 고객이 직접 찍은 것(과 본인 목소리를 고르면 녹음)을 올리고, Tim은 관리 화면 “자료 모으기”에서 AI 그림과 Typecast 목소리를 올립니다. 다 모이면 사이트가 영상을 자동으로 편집하고(기본), Tim이 확인해 고객에게 보여 줍니다. DaVinci Resolve로 편집하려면 “영상 편집”에서 바꾸고 제작 꾸러미를 내보냅니다.</p>
      </div>

      <ul className="space-y-3">
        {projects.map((p) => {
          const subject = p.participants[0];
          const next = STATUS[p.status]?.next;
          return (
            <li key={p.id} className="card">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-lg font-bold">
                  <span className="font-mono">{p.code}</span> · {subject?.name ?? "(이름 없음)"}
                </p>
                <span className="text-sm font-semibold text-stone-500">{next ? NEXT[next] : ""}</span>
              </div>
              <p className="text-stone-600">
                {p.stage} / 8 단계 · {statusLabel(p.status)}
              </p>
              <p className={alerted.has(p.id) ? "font-bold text-red-700" : "text-sm text-stone-500"}>
                AI 비용 약 ${(cost.get(p.id) ?? 0).toFixed(2)}
                {alerted.has(p.id) ? ` · ${costAlertUsd()}달러 넘음 — 확인해 주세요` : ""}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {subject ? (
                  <form action={openStoryHere.bind(null, subject.id)}>
                    <button className="w-full rounded-xl bg-teal-700 px-3 py-2.5 font-semibold text-white">
                      고객 화면 열기
                    </button>
                  </form>
                ) : (
                  <span />
                )}
                <Link
                  href={`/admin/projects/${p.id}`}
                  className="rounded-xl bg-white px-3 py-2.5 text-center font-semibold ring-1 ring-stone-300"
                >
                  관리 화면
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
