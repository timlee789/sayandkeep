import { db } from "@/lib/db";
import { asAsk, chapterSec, moodName, planSec, voiceRoomSec, type Plan } from "@/lib/clips/common";
import { voiceOf } from "@/lib/voices";
import { clipsBackToFinal, clipsNarration, clipsRemakeFinal, clipsRetry } from "@/app/admin/clipsActions";
import { EDIT_RULES } from "@/lib/clips/rules";

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const when = (d: Date) => d.toLocaleString("ko-KR", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "short" });

/** DEC-050 ③ 영상 편집 on the admin page: the answers, the files, the edit plans, narration, retry. */
export default async function ClipsPanel({ projectId }: { projectId: string }) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  if (p.videoKind !== "clips") return null;
  const [clips, plans, reads, failed, cost] = await Promise.all([
    db.clip.findMany({ where: { projectId }, orderBy: [{ order: "asc" }, { createdAt: "asc" }] }),
    db.editPlan.findMany({ where: { projectId }, orderBy: { version: "desc" } }),
    db.scriptRead.findMany({ where: { projectId, status: "ok" } }),
    db.event.findFirst({ where: { projectId, type: "clips_failed" }, orderBy: { createdAt: "desc" } }),
    db.job.aggregate({ where: { projectId }, _sum: { inputTokens: true, outputTokens: true, audioSeconds: true } }),
  ]);
  const ask = asAsk(p.clipAsk);
  const approved = plans.find((x) => x.status === "approved");
  const plan = approved ? (approved.json as Plan) : null;
  const videoSec = clips.filter((c) => c.kind === "video" && c.status !== "removed").reduce((n, c) => n + (c.durationSec ?? 0), 0);
  const v = voiceOf(p.voicePick);

  return (
    <section className="card space-y-4">
      <h2 className="text-lg font-bold">③ 영상 편집</h2>

      {p.status === "clips_failed" && (
        <div className="rounded border border-red-300 bg-red-50 p-3">
          <p className="font-bold text-red-700">멈췄어요</p>
          <pre className="whitespace-pre-wrap text-sm">{JSON.stringify(failed?.detail ?? {}, null, 1)}</pre>
          <form action={clipsRetry.bind(null, projectId)}>
            <button className="btn-primary mt-2">다시 하기</button>
          </form>
        </div>
      )}
      {p.status === "clips_comment" && (
        <div className="rounded border border-amber-300 bg-amber-50 p-3">
          <p className="font-bold">고객 말씀</p>
          <p className="whitespace-pre-wrap">{p.videoComment}</p>
          <div className="mt-2 flex gap-2">
            <form action={clipsRemakeFinal.bind(null, projectId)}>
              <button className="btn-secondary">완성본 다시 만들기</button>
            </form>
            <form action={clipsBackToFinal.bind(null, projectId)}>
              <button className="btn-secondary">완성본 다시 보여 주기</button>
            </form>
          </div>
        </div>
      )}

      {ask && (
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-stone-500">어디</dt>
          <dd>{ask.where}</dd>
          <dt className="text-stone-500">누구와</dt>
          <dd>
            {ask.who}
            {ask.whoNote ? ` (${ask.whoNote})` : ""}
          </dd>
          <dt className="text-stone-500">길이 · 느낌</dt>
          <dd>
            목표 {mmss(ask.lengthSec)} · {moodName(ask.mood)}
          </dd>
          {ask.must && (
            <>
              <dt className="text-stone-500">꼭 넣기</dt>
              <dd>{ask.must}</dd>
            </>
          )}
          {ask.avoid && (
            <>
              <dt className="text-stone-500">빼기</dt>
              <dd>{ask.avoid}</dd>
            </>
          )}
          <dt className="text-stone-500">순서</dt>
          <dd>{ask.order === "customer" ? `고객 순서: ${ask.orderNote ?? ""}` : "찍은 순서"}</dd>
          {ask.faces && (
            <>
              <dt className="text-stone-500">크게 안 나오게</dt>
              <dd>{ask.faces}</dd>
            </>
          )}
          <dt className="text-stone-500">고치기</dt>
          <dd>{p.editFixes}번</dd>
          <dt className="text-stone-500">AI 비용 기록</dt>
          <dd>
            토큰 {cost._sum.inputTokens ?? 0} / {cost._sum.outputTokens ?? 0} · 받아쓰기 {Math.round(cost._sum.audioSeconds ?? 0)}초
          </dd>
        </dl>
      )}

      <details>
        <summary className="cursor-pointer font-bold">
          올린 파일 {clips.filter((c) => c.status !== "removed").length}개 · 영상 {mmss(videoSec)}
        </summary>
        <table className="mt-2 w-full text-sm">
          <tbody>
            {clips.map((c) => (
              <tr key={c.id} className={c.status === "removed" ? "text-stone-400" : ""}>
                <td className="pr-2 font-mono">{c.name}</td>
                <td className="pr-2">{c.kind === "video" ? mmss(c.durationSec ?? 0) : "사진"}</td>
                <td className="pr-2">{c.shotAt ? when(c.shotAt) : "—"}</td>
                <td className="pr-2">{c.timeSource ?? ""}</td>
                <td className="pr-2">{c.status}</td>
                <td className="text-red-600">{c.error ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      {plans.length > 0 && (
        <div>
          <p className="font-bold">편집표</p>
          <ul className="text-sm">
            {plans.map((e) => (
              <li key={e.id}>
                v{e.version} · {e.status} · {mmss(planSec(e.json as Plan))}
                {e.why ? ` · ${e.why}` : ""}
                {e.draftKey && (
                  <>
                    {" "}
                    · <a className="underline" href={`/api/file/editdraft/${e.id}`} target="_blank">초안 보기</a>
                  </>
                )}
                {e.error && <span className="text-red-600"> · {e.error}</span>}
                {(() => {
                  // RULES v1: where the plan stands by the rules (Tim tunes EDIT_RULES from this)
                  const pl = e.json as Plan;
                  if (!pl.stats) return null;
                  const st = pl.stats;
                  return (
                    <div className="text-xs text-stone-600">
                      규칙: 이동 {st.travelPct}% · 사람 {st.peoplePct}% · 풍경 {st.sceneryPct}% · 토막 {st.shots}개(파일 {st.files}개, 한 파일 최대 {st.maxPerFile}) · {EDIT_RULES.minScore}점 아래 {st.lowScore}{st.hearts ? ` · 고객 ❤ ${st.hearts}` : ""}
                      {pl.short && pl.maxSec ? ` · 좋은 장면이 모자라 짧음(최대 ${Math.round(pl.maxSec / 60)}분)` : ""}
                      {pl.breaks?.length ? <span className="text-red-600"> · 남은 어김: {pl.breaks.join(" / ")}</span> : null}
                      {pl.notes ? ` · ${pl.notes}` : ""}
                    </div>
                  );
                })()}
              </li>
            ))}
          </ul>
        </div>
      )}

      {plan && (
        <div>
          <p className="font-bold">
            목소리: {plan.voice ?? "아직"}
            {plan.voice === "typecast" && v ? ` · ${v.name} (${v.typecast})` : ""}
          </p>
          <ol className="mt-1 space-y-3 text-sm">
            {plan.chapters.map((c, i) => {
              const r = reads.find((x) => x.no === i + 1);
              return (
                <li key={i} className="rounded border border-stone-200 p-2">
                  <b>
                    {i + 1}. {c.label}
                  </b>{" "}
                  · {mmss(chapterSec(c))} · 목소리 자리 {Math.round(voiceRoomSec(c))}초
                  {c.voice?.on ? <p className="mt-1">“{c.voice.text}”</p> : <p className="text-stone-400">목소리 없음</p>}
                  {r && <audio controls preload="none" src={`/api/file/read/${r.id}`} className="mt-1 w-full" />}
                  {c.voice?.on && plan.voice === "typecast" && (
                    <form action={clipsNarration.bind(null, projectId)} className="mt-1 flex items-center gap-2">
                      <input type="hidden" name="chapter" value={i} />
                      <input type="file" name="audio" accept="audio/*" required />
                      <button className="btn-secondary">{r ? "바꾸기" : "올리기"}</button>
                    </form>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
      {p.autoVideoPath && (
        <p>
          <a className="underline" href={`/api/file/video/${p.id}`} target="_blank">
            완성본 보기
          </a>
        </p>
      )}
    </section>
  );
}
