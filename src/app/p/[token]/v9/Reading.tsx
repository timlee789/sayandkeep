import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import SceneRecorder from "@/components/SceneRecorder";
import { readLine } from "@/lib/reading";
import { doneReading, okReading } from "../v9actions";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

/**
 * DEC-038 ② 말하는 영상 · 대본 읽기 (status reading): after Tim approves the scenes, the customer reads
 * each scene's words aloud, listens, and approves it ([좋아요]). When every scene is approved,
 * [다 읽었어요] moves on; the backgrounds and the person card are made meanwhile.
 */
export async function ReadingStage({ token, found, who, exit }: { token: string; found: Found; who: string; exit: string }) {
  const { project } = found;
  const sc = await db.scenario.findFirst({
    where: { projectId: project.id, status: "approved" },
    orderBy: { version: "desc" },
    include: { scenes: { orderBy: { order: "asc" }, include: { assets: { where: { kind: "narration", status: { in: ["review", "ok"] } }, orderBy: { createdAt: "desc" } } } } },
  });
  const lines = (sc?.scenes ?? []).map((s) => ({ s, text: readLine(s), rec: s.assets[0] ?? null })).filter((x) => x.text);
  const ok = lines.filter((x) => x.rec?.status === "ok").length;
  const all = lines.length > 0 && ok === lines.length;
  const next = lines.find((x) => x.rec?.status !== "ok");
  return (
    <Shell
      who={who}
      step={3}
      back={exit}
      map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}
      foot={
        all ? (
          <form action={doneReading.bind(null, token)}>
            <Submit>다 읽었어요 · 넘어가기</Submit>
          </form>
        ) : undefined
      }
    >
      <h1>대본을 읽어 녹음해 주세요</h1>
      <p className="k-mute" style={{ margin: 0 }}>
        장면마다 아래 글을 소리 내어 읽어 주세요. 읽고 나서 들어 보시고, 마음에 드시면 [좋아요]를 눌러 주세요. 이 목소리가 영상에 그대로 들어가요.
      </p>
      <div className="k-note">
        <b>잘 녹음하는 법</b>
        조용한 방에서, 휴대폰을 입에서 한 뼘쯤 떨어뜨리고, 평소 말하듯 천천히 읽어 주세요. 틀리면 다시 읽으시면 돼요.
      </div>
      <p style={{ fontWeight: 800, marginTop: 14 }}>
        {ok} / {lines.length} 장면 끝{next && !all ? ` · 다음은 ${lines.indexOf(next) + 1}번 장면` : ""}
      </p>
      {lines.map(({ s, text, rec }, i) => (
        <div key={s.id} id={`read-${i + 1}`} className={`k-read${rec?.status === "ok" ? " ok" : ""}`}>
          <span className="k-read-no">
            {i + 1}번 장면{rec?.status === "ok" ? " · ✓ 좋아요" : ""}
          </span>
          <p className="k-read-text">{text}</p>
          {rec ? (
            <>
              <audio controls preload="none" src={`/api/file/asset/${rec.id}?t=${encodeURIComponent(token)}`} />
              {rec.match !== null && rec.match < 0.7 && <p className="k-warn" style={{ margin: 0 }}>글과 조금 다르게 들려요. 괜찮으시면 그대로 두셔도 되고, 다시 읽으셔도 돼요.</p>}
              {rec.status === "review" && (
                <form action={okReading.bind(null, token, rec.id)}>
                  <Submit>좋아요, 이걸로 할게요</Submit>
                </form>
              )}
              <SceneRecorder token={token} sceneId={s.id} redo kit="k" />
            </>
          ) : (
            <SceneRecorder token={token} sceneId={s.id} kit="k" />
          )}
        </div>
      ))}
    </Shell>
  );
}
