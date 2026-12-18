import type { resolveToken } from "@/lib/access";
import { Shell } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import SceneRecorder from "@/components/SceneRecorder";
import { blocksFor } from "@/lib/readBlocks";
import { db } from "@/lib/db";
import { doneReading } from "../v9actions";
import { serviceTag } from "@/lib/services";
import { PlayButton } from "@/components/v9/Senior";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

/**
 * 대본 읽기 (status reading). DEC-038 ② and, since DEC-042 D2, ① 제가 다시 읽을게요: the customer reads the
 * script in blocks of about 30 seconds (설계 2-3), one block on the screen at a time:
 * [🎤 읽기 시작] → [■ 다 읽었어요] → listen → [좋아요, 다음으로] / [다시 읽기].
 * When every block is in, [다 읽었어요 · 넘어가기]; the Mac worker cuts the blocks per scene.
 * After 처음 녹음 그대로, only the scenes the first recording could not give are here.
 */
export async function ReadingStage({ token, found, who, exit }: { token: string; found: Found; who: string; exit: string }) {
  const { project } = found;
  const { blocks } = await blocksFor(project.id);
  const done = blocks.filter((b) => b.rec);
  const cur = blocks.find((b) => !b.rec) ?? null;
  const all = !cur;
  const fromOwn = project.narrationVoice === "self_original";
  // Tim 2026-12-06: read already at 3 대본 녹음 — only what those readings could not give is here
  const readFirst = project.narrationVoice === "self_read" && (await db.scriptRead.count({ where: { projectId: project.id, status: "ok" } })) > 0;
  const file = (id: string) => `/api/file/asset/${id}?t=${encodeURIComponent(token)}`;
  const pct = blocks.length ? Math.round((done.length / blocks.length) * 100) : 100;
  return (
    <Shell
      who={who}
      service={serviceTag(found.project)}
      step={3}
      back={exit}
      map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}
      foot={
        all ? (
          <form action={doneReading.bind(null, token)}>
            <Submit>다 읽었어요 · 넘어가기</Submit>
          </form>
        ) : cur ? (
          // UI 새 옷: the recorder stays at the bottom while the text scrolls above it
          <SceneRecorder key={cur.no} token={token} sceneId={cur.sceneIds[0]} blockNo={cur.no} kit="k" />
        ) : undefined
      }
    >
      {/* UI 새 옷 (Tim 2026-12-05): a short title, where you are as "2 / 3", the block, the tips folded */}
      <h1>{all ? "다 읽으셨어요" : "소리 내어 읽어 주세요"}</h1>
      <p className="k-lead">{all ? "아래 버튼을 눌러 주세요." : fromOwn ? "처음 녹음에서 찾지 못한 부분만이에요." : readFirst ? "먼저 읽어 주신 녹음에서 잘 들리지 않은 부분만이에요." : "이 목소리가 영상에 그대로 들어가요."}</p>
      <div className="k-read-pos">
        <div className="k-meter" role="progressbar" aria-valuenow={done.length} aria-valuemin={0} aria-valuemax={blocks.length} aria-label="읽은 묶음">
          <i style={{ width: `${pct}%` }} />
        </div>
        <span>
          <b>{cur ? cur.no : blocks.length}</b> / {blocks.length}
        </span>
      </div>
      {cur && (
        <div className="k-read k-read-now">
          <span className="k-read-no">{cur.sec < 45 ? `${Math.max(5, Math.round(cur.sec / 5) * 5)}초쯤` : "1분쯤"}</span>
          <div className="k-read-text">
            {cur.lines.map((l) => (
              <p key={l.sceneId}>{l.text}</p>
            ))}
          </div>
        </div>
      )}
      {!all && (
        <details className="k-fold">
          <summary>잘 녹음하는 법</summary>
          조용한 방에서, 휴대폰을 입에서 한 뼘쯤 떨어뜨리고, 평소 말하듯 천천히 읽어 주세요. 틀리면 [다시 읽기]를 누르고 처음부터 읽으시면 돼요. 읽는 동안 화면은 꺼지지 않아요.
        </details>
      )}
      {done.length > 0 && (
        <details className="k-fold" open={all}>
          <summary>읽은 것 다시 듣기 ({done.length})</summary>
          {done.map((b) => (
            <div key={b.no} className="k-read ok">
              <span className="k-read-no">{b.no}번째 · 다 읽음</span>
              <p className="k-read-text k-small">{b.text}</p>
              <PlayButton src={file(b.rec!.id)} label="읽은 것 들어 보기" />
              {b.rec!.match !== null && b.rec!.match < 0.7 && (
                <p className="k-warn" style={{ margin: 0 }}>
                  글과 조금 다르게 들려요. 괜찮으시면 그대로 두셔도 되고, 다시 읽으셔도 돼요.
                </p>
              )}
              <SceneRecorder token={token} sceneId={b.sceneIds[0]} blockNo={b.no} redo kit="k" />
            </div>
          ))}
        </details>
      )}
    </Shell>
  );
}
