import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell } from "@/components/v9/Shell";
import { ConfirmButton, Submit } from "@/components/v9/Client";
import { AutoRefresh, Recorder } from "@/components/v9/Recorder";
import { storySeconds } from "@/lib/story";
import { KEEP_STORY_MAX_SEC, KEEP_TAKE_MAX_SEC } from "@/lib/keep/rules";
import { dropLastStory } from "../v9actions";
import { keepDoneTelling } from "../keepActions";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

const spoken = (sec: number | null) => {
  if (!sec) return "";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m ? `${m}분 ` : ""}${s || !m ? `${s}초` : ""}`.trim();
};

/**
 * 말씀만 하세요 (keep): the screens of the fourth service. No step map, no prices, no payment words (it is free).
 * This file holds the recording screen; the screens after [다 했어요] come with the next tasks.
 */
export async function V9Keep({ token, found }: { token: string; found: Found; sp: Record<string, string | string[] | undefined> }) {
  const { project, participant } = found;
  const who = `${participant.name && participant.name !== "고객" ? `${participant.name}님의` : "나의"} 이야기`;

  if (project.status !== "telling") {
    return (
      <Shell who={who} back="/keep">
        <h1>잠시만 기다려 주세요</h1>
        <p className="k-mute">곧 이어서 보여 드릴게요.</p>
        <AutoRefresh />
      </Shell>
    );
  }

  const [all, used, lastEvent] = await Promise.all([
    db.telling.findMany({ where: { projectId: project.id, part: "story", excluded: false }, orderBy: { createdAt: "asc" } }),
    storySeconds(project.id),
    db.event.findFirst({ where: { projectId: project.id, type: { in: ["hearing_empty", "telling", "voice", "story_telling"] } }, orderBy: { createdAt: "desc" }, select: { type: true } }),
  ]);
  const last = all.at(-1);
  // the last [다 했어요] found no words in the recording
  const heardNothing = lastEvent?.type === "hearing_empty";
  const left = KEEP_STORY_MAX_SEC - used;
  const perTake = Math.min(KEEP_TAKE_MAX_SEC, left);

  return (
    <Shell who={who} back="/keep">
      <h1>말씀해 주세요</h1>
      <p>어떤 이야기든 좋아요. 편하게 말씀하세요.</p>
      {heardNothing && <p className="k-warn">소리가 들리지 않았어요. 다시 말씀해 주세요.</p>}
      {left > 0 ? (
        <div className="k-say">
          <Recorder token={token} part="story" maxSec={perTake} autoSend via="keep" label={last ? "이어서 녹음" : "녹음 시작"} />
          <p className="k-mute k-small" style={{ textAlign: "center" }}>한 이야기에 30분까지</p>
        </div>
      ) : (
        <p className="k-warn">이 이야기는 녹음을 30분까지 받아요. 다 채우셨어요. 아래 [다 했어요]를 눌러 주세요.</p>
      )}
      {last && (
        <section className="k-sofar" aria-label="녹음한 조각">
          <ol className="k-sofar-list">
            {all.map((t, i) => (
              <li key={t.id}>
                <span className="k-sofar-n">{i + 1}</span>
                <div className="k-sofar-b">
                  <span className="k-mute k-small">{spoken(t.durationSec)}</span>
                  <audio controls preload="none" src={`/api/file/voice/${t.id}?t=${encodeURIComponent(token)}`} aria-label={`${i + 1}번째 녹음 듣기`} />
                  {t.id === last.id && (
                    <ConfirmButton
                      className="k-tlink"
                      label="지우기"
                      title="마지막 녹음을 지울까요?"
                      body="지운 녹음은 글로 옮기지 않아요. 그 앞의 녹음은 그대로 있어요."
                      yes="네, 지울게요"
                      action={dropLastStory.bind(null, token, last.id)}
                    />
                  )}
                </div>
              </li>
            ))}
          </ol>
          <form action={keepDoneTelling.bind(null, token)}>
            <Submit className="k-btn k-next">다 했어요</Submit>
          </form>
        </section>
      )}
    </Shell>
  );
}
