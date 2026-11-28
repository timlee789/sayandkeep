import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { isAdmin } from "@/lib/access";
import { STATUS, statusLabel } from "@/lib/status";
import { login, openStoryHere, startTestStory } from "./admin/actions";
import { LoginForm } from "@/components/AdminForms";

const STEPS = [
  ["원하는 것 말하기", "남기고 싶은 이야기를 편하게 말씀하시고 사진을 보여 주세요."],
  ["기획서 보기", "들려주신 이야기로 “이렇게 만들겠습니다”를 보여 드려요. 빼고 순서를 바꾸실 수 있어요."],
  ["이야기 더 들려주기", "이야기마다 더 하고 싶은 말과 사진을 보태 주세요."],
  ["몇 가지만 확인", "만들기 전에 꼭 필요한 것만 한두 가지 여쭤요."],
  ["초안 읽기", "들려주신 말투 그대로 글로 엮은 초안을 읽어 보세요."],
  ["승인", "괜찮으시면 승인, 고칠 곳이 있으면 말씀해 주세요."],
];

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-5 py-12">
      <p className="text-lg font-semibold text-teal-800">SayAndKeep</p>
      <h1 className="mt-2 text-4xl font-bold leading-tight">
        말씀하시면,
        <br />
        남겨 드립니다.
      </h1>
      <p className="mt-4 text-xl text-stone-700">
        들려주신 이야기와 보여주신 사진으로 영상이나 책을 만들어 드립니다. 받으신 링크를 누르면 바로
        시작하실 수 있어요.
      </p>

      <ol className="mt-8 space-y-3">
        {STEPS.map(([title, body], i) => (
          <li key={title} className="card flex gap-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-700 text-lg font-bold text-white">
              {i + 1}
            </span>
            <div>
              <p className="text-xl font-bold">{title}</p>
              <p className="text-lg text-stone-700">{body}</p>
            </div>
          </li>
        ))}
      </ol>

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
        <LoginForm action={login} next="/" autoFocus={false} />
      </section>
    );
  }
  const projects = await db.project.findMany({
    orderBy: { createdAt: "desc" },
    include: { participants: { where: { role: "subject" } } },
  });

  return (
    <section className="mt-10 space-y-4 rounded-3xl bg-amber-50 p-5 ring-1 ring-amber-200">
      <div>
        <h2 className="text-2xl font-bold">시험하기 (Tim만 보임)</h2>
        <p className="mt-1 text-stone-700">
          고객 화면은 이 창에서 열립니다. 돌아오려면 뒤로 가기를 누르거나 주소창에 localhost:3210을 다시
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
                {p.stage} / 6 단계 · {statusLabel(p.status)}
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
