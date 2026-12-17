import { Suspense } from "react";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import AdminShell from "@/components/AdminShell";
import TextTodos from "@/components/TextTodos";
import { dueTexts } from "@/lib/texts";
import GuideFields from "@/components/GuideFields";
import PlanEditor from "@/components/PlanEditor";
import FollowUpPanel from "@/components/FollowUpPanel";
import DraftEditor from "@/components/DraftEditor";
import ScenarioEditor from "@/components/ScenarioEditor";
import LookPanel from "@/components/LookPanel";
import ScenePlanEditor from "@/components/ScenePlanEditor";
import AssetBoard from "@/components/AssetBoard";
import PictureCheckPanel from "@/components/PictureCheckPanel";
import ClipsPanel from "@/components/ClipsPanel";
import { statusLabel } from "@/lib/status";
import { OpenAsCustomerButton, ReissueLinkButton } from "@/components/AdminForms";
import { SCOPE_KEYS, SCOPE_LABEL } from "@/lib/scope";
import { openAsCustomer, reissueLink, retryTranscript, unhideProject, savePilot, saveProjectGuide, saveTranscript, setGates } from "../../actions";
import { configuredProvider } from "@/lib/transcribe";
import { agoText, boardRow, NEXT_LABEL, PHASES } from "@/lib/adminBoard";
import Link from "next/link";

export default function ProjectPage({ params }: PageProps<"/admin/projects/[id]">) {
  return (
    <Suspense fallback={<p className="p-10 text-center text-stone-500">여는 중…</p>}>
      <AdminShell area="make" narrow>
        <Detail params={params} />
      </AdminShell>
    </Suspense>
  );
}

const when = (d: Date) =>
  d.toLocaleString("ko-KR", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "short" });

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = await db.project.findUnique({
    where: { id },
    include: {
      participants: true,
      guide: true,
      tellings: { orderBy: { createdAt: "asc" } },
      showings: { orderBy: { createdAt: "asc" } },
      scope: true,
      messages: { orderBy: { createdAt: "asc" } },
      jobs: { orderBy: { createdAt: "desc" }, take: 20 },
      events: { orderBy: { createdAt: "desc" }, take: 30 },
    },
  });
  if (!project) notFound();
  const [row, texts] = await Promise.all([boardRow(project.id), dueTexts()]);
  const subject = project.participants.find((p) => p.role === "subject");
  const sttReady = Boolean(configuredProvider());
  const sttFailures = project.jobs.filter((j) => j.type === "transcribe" && j.status !== "done");
  const tokens = project.jobs.reduce(
    (a, j) => ({ in: a.in + (j.inputTokens ?? 0), out: a.out + (j.outputTokens ?? 0) }),
    { in: 0, out: 0 },
  );

  return (
    <div className="space-y-8">
      <TextTodos due={texts.filter((t) => t.project.id === project.id)} />
      <header>
        <h1 className="text-2xl font-bold">
          <span className="font-mono">{project.code}</span> · {subject?.name}
        </h1>
        <p className="text-stone-500">
          {project.stage}단계 · {statusLabel(project.status)} · 만든 날 {when(project.createdAt)}
        </p>
        {project.erasedAt ? (
          <p className="mt-2 rounded-xl bg-stone-100 p-3 text-sm">고객이 {when(project.erasedAt)}에 지웠어요. 녹음과 글은 모두 지워졌고 되살릴 수 없어요.</p>
        ) : (
          project.hiddenAt && (
            <form action={unhideProject.bind(null, project.id)} className="mt-2 flex flex-wrap items-center gap-3 rounded-xl bg-stone-100 p-3 text-sm">
              <span>고객이 {when(project.hiddenAt)}에 「내 영상」에서 지웠어요 (말씀·녹음은 그대로 있어요).</span>
              <button className="rounded-lg bg-white px-3 py-1 font-semibold ring-1 ring-stone-300">다시 보이게</button>
            </form>
          )
        )}
        {subject && (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap items-start gap-3">
              <OpenAsCustomerButton action={openAsCustomer.bind(null, subject.id)} />
              <ReissueLinkButton action={reissueLink.bind(null, subject.id)} />
            </div>
            <details className="text-sm text-stone-500">
              <summary className="cursor-pointer">이 두 버튼은?</summary>
              “고객 화면 열어 보기”는 12시간 동안 쓸 수 있는 링크로 엽니다. 고객의 링크는 그대로이고,
              거기서 누른 것은 실제로 저장됩니다. “새 링크 만들기”는 고객 링크를 바꿀 때만 쓰세요.
            </details>
          </div>
        )}
      </header>

      {/* Tim 2026-12-11: "관리자가 해야 할 일이 바로 보이도록" — one box: whose turn, and Tim's one thing to do */}
      {row && <NowBox row={row} />}

      {/* The newest stage first: what Tim has to do now is at the top. */}
      <PictureCheckPanel projectId={project.id} />

      <ClipsPanel projectId={project.id} />

      <AssetBoard projectId={project.id} />

      <ScenePlanEditor projectId={project.id} />

      {project.making === "v4" && <LookPanel projectId={project.id} />}

      <ScenarioEditor projectId={project.id} status={project.status} making={project.making} />

      <DraftEditor projectId={project.id} stage={project.stage} status={project.status} />

      <FollowUpPanel projectId={project.id} stage={project.stage} />

      <PlanEditor projectId={project.id} />

      <details className="rounded-2xl bg-stone-50 p-4 ring-1 ring-stone-200">
        <summary className="cursor-pointer text-lg font-bold">
          기록 · 설정 <span className="text-sm font-normal text-stone-500">— 들려준 이야기, 범위, 확인 스위치, 안내, 시범 기록, 지난 일 (평소엔 안 열어도 돼요)</span>
        </summary>
        <div className="mt-4 space-y-8">
      <section className="card">
        <h2 className="mb-2 text-lg font-bold">범위 (AI가 잡아 주는 다섯 가지)</h2>
        <table className="w-full text-left">
          <tbody className="divide-y divide-stone-200">
            {SCOPE_KEYS.map((key) => {
              const item = project.scope.find((s) => s.key === key);
              return (
                <tr key={key}>
                  <th className="w-40 py-2 font-semibold">{SCOPE_LABEL[key]}</th>
                  <td className="py-2">{item?.value ?? <span className="text-stone-400">—</span>}</td>
                  <td className="w-28 py-2 text-sm text-stone-500">
                    {item?.confirmed ? "고객 확인" : item?.deferred ? "나중에" : item?.value ? "들음(미확인)" : ""}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-bold">
          들려준 이야기 {project.tellings.length} · 보여준 자료 {project.showings.length}
        </h2>
        {!sttReady && (
          <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200">
            음성을 글로 옮기는 서비스가 아직 설정되지 않았습니다. 녹음은 저장되고 있고, 설정한 뒤 “다시 글로
            옮기기”를 누르면 됩니다.
          </p>
        )}
        {sttReady && sttFailures.length > 0 && (
          <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200">
            글로 옮기기 실패 {sttFailures.length}건 — 마지막 이유: {sttFailures[0].error}
          </p>
        )}
        <ul className="space-y-3">
          {project.tellings.map((t) => (
            <li key={t.id} className="card">
              <p className="mb-1 text-sm text-stone-500">
                {when(t.createdAt)} ·{" "}
                {t.kind === "voice"
                  ? `목소리 ${t.durationSec ?? "?"}초 · ${
                      t.transcribed
                        ? t.sttProvider === "tim"
                          ? "Tim이 고친 글"
                          : `${t.sttProvider}로 옮긴 글`
                        : "아직 글로 옮기지 못함"
                    }`
                  : "글"}
                {t.excluded && <b className="ml-2 text-amber-800">고객이 빼 달라고 함</b>}
              </p>
              {t.kind === "voice" ? (
                <>
                  <audio controls preload="none" src={`/api/file/voice/${t.id}`} className="w-full" />
                  <form action={saveTranscript.bind(null, t.id)} className="mt-2">
                    <textarea
                      name="text"
                      defaultValue={t.text ?? ""}
                      rows={Math.min(10, Math.max(3, Math.ceil((t.text?.length ?? 0) / 60)))}
                      className="field"
                      placeholder="들으면서 직접 적거나 고칠 수 있습니다."
                      aria-label="옮긴 글"
                    />
                    <div className="mt-2 flex gap-2">
                      <button className="rounded-lg bg-stone-100 px-3 py-1.5 font-semibold ring-1 ring-stone-300">
                        글 저장
                      </button>
                      <button
                        formAction={retryTranscript.bind(null, t.id)}
                        disabled={!sttReady}
                        className="rounded-lg bg-stone-100 px-3 py-1.5 font-semibold ring-1 ring-stone-300 disabled:opacity-40"
                      >
                        다시 글로 옮기기
                      </button>
                    </div>
                  </form>
                </>
              ) : (
                <p className="whitespace-pre-wrap">{t.text}</p>
              )}
            </li>
          ))}
        </ul>
        {project.showings.length > 0 && (
          <ul className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
            {project.showings.map((s) => (
              <li key={s.id} className="card p-3">
                {s.mime.startsWith("image/") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/file/showing/${s.id}`} alt={s.note ?? s.originalName} className="rounded-xl" />
                ) : (
                  <a href={`/api/file/showing/${s.id}`} className="underline">{s.originalName}</a>
                )}
                <p className="mt-2 whitespace-pre-wrap text-sm">{s.note}</p>
                <p className="text-xs font-semibold text-stone-600">
                  {s.familyOk === null ? "사용 범위 아직" : !s.familyOk ? "넣지 않음" : s.publicOk ? "공개 가능" : "가족만"}
                </p>
                <p className="text-xs text-stone-500">{when(s.createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2 className="mb-2 text-lg font-bold">AI가 고객에게 한 말</h2>
        <ul className="space-y-1">
          {project.messages.map((m) => (
            <li key={m.id}>
              <span className="mr-2 rounded bg-stone-100 px-1.5 py-0.5 text-xs font-semibold">
                {m.kind === "ack" ? "받아 줌" : m.kind === "card" ? "도움 카드" : "범위 확인"}
              </span>
              {m.text}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-stone-500">
          AI 사용: {project.jobs.length}번 · 입력 {tokens.in.toLocaleString()} / 출력 {tokens.out.toLocaleString()} 토큰
          {project.jobs.some((j) => j.status !== "done") && " · 일부는 AI 없이 기본 문장으로 답했습니다"}
        </p>
      </section>

      <section className="card">
        <h2 className="mb-2 text-lg font-bold">Tim 확인 스위치</h2>
        <form action={setGates.bind(null, project.id)} className="flex flex-wrap items-center gap-6">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="gatePlan" defaultChecked={project.gatePlan} className="h-5 w-5" />
            기획서를 보내기 전에 확인
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="gateDraft" defaultChecked={project.gateDraft} className="h-5 w-5" />
            초안을 보내기 전에 확인
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="gateScenario" defaultChecked={project.gateScenario} className="h-5 w-5" />
            시나리오를 보내기 전에 확인
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="gatePictures" defaultChecked={project.gatePictures} className="h-5 w-5" />
            장면 그림을 보내기 전에 확인
          </label>
          <label className="flex items-center gap-2">
            영상 길이
            <input name="targetSec" type="number" min={30} max={1800} defaultValue={project.targetSec} className="field w-24" />초
          </label>
          <button className="rounded-lg bg-stone-100 px-3 py-1.5 font-semibold ring-1 ring-stone-300">저장</button>
        </form>
      </section>

      {project.guide && (
        <section className="card">
          <h2 className="text-lg font-bold">이 고객의 이야기 안내</h2>
          <p className="mb-4 text-stone-500">
            여기서 고치면 이 고객에게만 적용됩니다. 이미 보여 준 말은 바뀌지 않습니다.
          </p>
          <form action={saveProjectGuide.bind(null, project.id)}>
            <GuideFields guide={project.guide} />
            <button className="mt-4 rounded-xl bg-teal-700 px-4 py-2.5 font-bold text-white">이 고객 안내 저장</button>
          </form>
        </section>
      )}

      <section className="card">
        <h2 className="mb-2 text-lg font-bold">시범 운영 기록 (6주차)</h2>
        <form action={savePilot.bind(null, project.id)} className="grid gap-3 sm:grid-cols-3">
          <label className="flex items-center gap-2 sm:col-span-3">
            <input type="checkbox" name="pilot" defaultChecked={project.pilot} className="h-5 w-5" />
            시범 이야기로 셉니다 (“사업” 칸의 시범 운영 숫자에 나옴)
          </label>
          <label>
            <span className="text-sm font-semibold">Tim이 쓴 시간 (분, 합계)</span>
            <input name="timMinutes" type="number" min={0} defaultValue={project.timMinutes} className="field mt-1" />
          </label>
          <label>
            <span className="text-sm font-semibold">초안의 사실 오류 (개)</span>
            <input name="factErrors" type="number" min={0} defaultValue={project.factErrors ?? ""} className="field mt-1" />
          </label>
          <label className="sm:col-span-3">
            <span className="text-sm font-semibold">메모 (고객이 막힌 곳, 도와 드린 것)</span>
            <textarea name="pilotNote" rows={2} defaultValue={project.pilotNote} className="field mt-1" />
          </label>
          <button className="justify-self-start rounded-lg bg-stone-100 px-3 py-1.5 font-semibold ring-1 ring-stone-300">
            저장
          </button>
        </form>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-bold">기록</h2>
        <ul className="text-sm text-stone-600">
          {project.events.map((e) => (
            <li key={e.id}>
              {when(e.createdAt)} · {e.type}
            </li>
          ))}
        </ul>
      </section>
        </div>
      </details>
    </div>
  );
}

const TURN_STYLE: Record<string, string> = {
  tim: "bg-amber-50 ring-amber-400",
  customer: "bg-sky-50 ring-sky-200",
  ai: "bg-stone-50 ring-stone-200",
  end: "bg-emerald-50 ring-emerald-200",
};

/** What happens now in this story: Tim's to-do in big letters, or whose turn it is. */
function NowBox({ row }: { row: NonNullable<Awaited<ReturnType<typeof boardRow>>> }) {
  const where = row.phase >= 0 ? `${row.phase + 1}/7 ${PHASES[row.phase]?.label ?? ""}` : "예전 방식";
  return (
    <section className={`rounded-2xl p-5 ring-2 ${TURN_STYLE[row.next]}`}>
      <p className="text-sm font-semibold text-stone-600">
        지금 · {NEXT_LABEL[row.next]} · {where} · {agoText(row.since)}
      </p>
      {row.todo ? (
        <p className="mt-1 text-2xl font-bold">✋ {row.todo}</p>
      ) : row.stuck ? (
        <p className="mt-1 text-2xl font-bold">⚠️ AI 작업이 오래 그대로예요 — 아래 진행 상태를 확인해 주세요</p>
      ) : (
        <p className="mt-1 text-xl font-bold">Tim이 할 일 없어요</p>
      )}
      <p className="mt-1 text-stone-700">{row.label}</p>
      {row.note && <p className="mt-1 font-semibold text-stone-800">{row.note}</p>}
      <Link href="/admin" className="mt-3 inline-block text-sm underline">← 할 일 목록으로</Link>
    </section>
  );
}
