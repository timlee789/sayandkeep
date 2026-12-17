import Link from "next/link";
import { Suspense } from "react";
import AdminShell from "@/components/AdminShell";
import { AreaTodos, FOLD, FOLD_NAME, Later } from "@/components/admin/Todos";
import { adminTodos } from "@/lib/adminTodo";
import { pilotFunnel, pilotRows, summarize } from "@/lib/pilot";

export default function BusinessPage({ searchParams }: PageProps<"/admin/business">) {
  return (
    <Suspense fallback={<p className="p-10 text-center text-stone-500">여는 중…</p>}>
      <AdminShell area="business">
        <Pilot searchParams={searchParams} />
      </AdminShell>
    </Suspense>
  );
}

const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
const n1 = (x: number | null) => (x === null ? "—" : x.toFixed(1));
const usd = (x: number | null) => (x === null ? "—" : `$${x.toFixed(2)}`);
const EASE = ["", "어려웠어요", "보통이에요", "쉬웠어요"];

async function Pilot({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const all = (await searchParams).all === "1";
  let rows = await pilotRows(!all);
  const noneFlagged = !all && rows.length === 0;
  if (noneFlagged) rows = await pilotRows(false);
  const s = summarize(rows);

  return (
    <div className="space-y-8">
      <AreaTodos area="business" t={await adminTodos()} />

      <Funnel />

      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="mb-1 text-xl font-bold">시범 운영 숫자</h2>
          <p className="text-stone-500">
            {noneFlagged
              ? "아직 “시범”으로 표시한 이야기가 없어 모든 이야기를 보여 줍니다. 이야기 상세 화면 아래 “시범 운영 기록”에서 표시하세요."
              : all
                ? "모든 이야기"
                : "시범으로 표시한 이야기만"}
          </p>
        </div>
        <div className="flex gap-3">
          <Link href={all ? "/admin/business" : "/admin/business?all=1"} className="link">
            {all ? "시범만 보기" : "모두 보기"}
          </Link>
          <a href={`/api/admin/pilot${all || noneFlagged ? "?all=1" : ""}`} className="link">
            표로 내려받기 (CSV)
          </a>
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {[
          ["승인까지 간 이야기", `${s.approved} / ${s.projects}`],
          ["Tim 손 안 대고 승인 (자동 진행률)", pct(s.autoRate)],
          ["시작~승인 평균", s.avgDays === null ? "—" : `${n1(s.avgDays)}일`],
          ["Tim 시간 평균", s.avgTimMinutes === null ? "—" : `${Math.round(s.avgTimMinutes)}분`],
          ["이야기당 AI·전사 비용 (추정)", usd(s.avgCost)],
          ["고객:AI 글자 비율 (목표 9 이상)", n1(s.avgTalkRatio)],
          ["3일 넘게 멈춘 곳", s.stoppedAt.join(", ") || "없음"],
        ].map(([k, v]) => (
          <div key={k} className="card p-4">
            <p className="text-base text-stone-500">{k}</p>
            <p className="mt-1 text-xl font-bold">{v}</p>
          </div>
        ))}
      </section>

      <details className={FOLD}>
        <summary className={FOLD_NAME}>이야기별 자세한 표 ({rows.length}개)</summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[1300px] text-left text-base">
          <thead className="text-stone-500">
            <tr className="[&>th]:px-2 [&>th]:py-1">
              <th>이야기</th>
              <th>단계</th>
              <th>걸린 날</th>
              <th>이야기·목소리</th>
              <th>고객:AI</th>
              <th>도움 카드</th>
              <th>범위 질문</th>
              <th>보완 요청</th>
              <th>수정</th>
              <th>Tim</th>
              <th>사실 오류</th>
              <th>비용</th>
              <th>고객 한마디</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200">
            {rows.map((r) => (
              <tr key={r.id} className="align-top [&>td]:px-2 [&>td]:py-2">
                <td>
                  <Link href={`/admin/projects/${r.id}`} className="link font-mono">
                    {r.code}
                  </Link>{" "}
                  {r.name}
                  {r.pilot && <span className="ml-1 rounded bg-teal-100 px-1 text-base text-teal-800">시범</span>}
                </td>
                <td>
                  {r.stageName}
                  {!r.approvedAt && r.idleDays >= 3 && (
                    <span className="block text-amber-800">{Math.floor(r.idleDays)}일째 멈춤</span>
                  )}
                </td>
                <td>{r.days === null ? "—" : `${n1(r.days)}일`}</td>
                <td>
                  {r.tellings}개 · {n1(r.voiceMin)}분
                </td>
                <td className={r.talkRatio !== null && r.talkRatio < 9 ? "text-amber-800" : ""}>{n1(r.talkRatio)}</td>
                <td>{r.helpCards}</td>
                <td className={r.scopeAsks > 5 ? "text-amber-800" : ""}>{r.scopeAsks}</td>
                <td>{r.followUps}</td>
                <td>
                  {r.revisionRounds}번 · 의견 {r.comments} · v{r.draftVersions}
                </td>
                <td>
                  보내기 {r.timGate} · 손댐 {r.timFix} · 결정 {r.exceptions}
                  <span className="block">{r.timMinutes}분</span>
                  {r.approvedAt && <span className="block font-semibold">{r.auto ? "자동" : "Tim 도움"}</span>}
                </td>
                <td>{r.factErrors ?? "—"}</td>
                <td>{usd(r.costUsd)}</td>
                <td>
                  {r.feedback ? (
                    <>
                      {r.feedback.ease ? EASE[r.feedback.ease] : ""}
                      {r.feedback.hardest && <span className="block">어려움: {r.feedback.hardest}</span>}
                      {r.feedback.note && <span className="block">“{r.feedback.note}”</span>}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </details>
      <p className="text-base text-stone-500">
        비용은 추정입니다 (Claude Opus 5.5 입력 $4·출력 $20 / 100만 토큰, 전사 분당 $0.006). 요금표를 확인하고 바뀌면 .env의
        PRICE_ 값으로 고칩니다. “손댐”은 기획서·초안 고치기, 다시 만들기, 요청 빼기·추가 같은 일이고, “보내기”는 확인 스위치
        때문에 누른 횟수입니다.
      </p>

      <Later items={["매일 AI 비용", "주간 보고", "결제"]} />
    </div>
  );
}

/** Tim 2026-12-12: the invited pilot customers, from link to family, at a glance. */
async function Funnel() {
  const f = await pilotFunnel();
  const cells: [string, string | number][] = [
    ["초대 링크 (연 사람 / 만든 수)", `${f.opened} / ${f.invites}`],
    ["이야기 시작", f.started],
    ["만들기 시작 (무료 시작 누름)", f.making],
    ["완성 영상 받음", f.delivered],
    ["완성 영상 열어 봄 (고객)", f.opened_video],
    ["완성 영상 내려받음", f.downloaded],
    ["YouTube 주소 넣음", f.youtube],
    ["무료로 해 드린 고치기", f.freeFixes],
  ];
  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <h2 className="mb-3 font-bold">초대 고객 시범 숫자</h2>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {cells.map(([k, v]) => (
          <div key={k} className="rounded-lg bg-stone-50 p-3">
            <div className="text-base text-stone-500">{k}</div>
            <div className="text-xl font-bold">{v}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
