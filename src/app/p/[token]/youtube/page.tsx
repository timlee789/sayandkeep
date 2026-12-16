import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Icon } from "@/components/v9/Icons";
import { Opening, Shell } from "@/components/v9/Shell";
import { ConfirmButton, CopyButton, Submit, YoutubeLinkForm } from "@/components/v9/Client";
import { AutoRefresh } from "@/components/v9/Recorder";
import { resolveTokenOnce } from "@/lib/access";
import { db } from "@/lib/db";
import { serviceTag } from "@/lib/services";
import { FINISHED, packBeingMade, packReady } from "@/lib/youtube";
import { clearYoutubeLink, makeYoutubeWords, saveYoutubeLink } from "../v9actions";

/** writing the titles and drawing the pictures goes on after the button's answer */
export const maxDuration = 300;

/**
 * Tim 2026-12-16: 유튜브 자료, only for the videos a customer asks for ([YouTube 자료 받기] on 내 영상) — it stood on every
 * finished video's page before. DEC-042 D1: save → YouTube app → title and description → "일부 공개" → the link back.
 */
export default function Page({ params }: PageProps<"/p/[token]/youtube">) {
  return (
    <Suspense fallback={<Opening />}>
      <YoutubeWords params={params} />
    </Suspense>
  );
}

async function YoutubeWords({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await resolveTokenOnce(token);
  if (!found || found.participant.role !== "subject" || !FINISHED.includes(found.project.status)) redirect(`/p/${token}`);
  const { project } = found;
  const pack = await db.youtubePack.findUnique({ where: { projectId: project.id } });
  const frame = (children: React.ReactNode) => (
    <Shell who="YouTube 자료" service={serviceTag(project)} back={project.accountId ? "/my" : `/p/${token}`}>
      {children}
    </Shell>
  );
  if (!pack || !packReady(pack)) {
    const making = await packBeingMade(project.id);
    return frame(
      making ? (
        <>
          <AutoRefresh />
          <h1>YouTube 자료를 만들고 있어요</h1>
          <p>1분쯤 걸려요. 다 되면 여기에 나와요.</p>
        </>
      ) : (
        <>
          <h1>YouTube 자료를 만들까요?</h1>
          <p>제목, 설명, 썸네일을 만들어 드려요.</p>
          <form action={makeYoutubeWords.bind(null, token)}>
            <Submit>만들어 주세요</Submit>
          </form>
        </>
      ),
    );
  }
  const t = encodeURIComponent(token);
  const thumbs = pack.thumbs as string[];
  return frame(
    <>
      <h1>YouTube에 올리기</h1>
      {project.youtubeUrl && (
        <>
          <a className="k-btn k-primary" href={project.youtubeUrl} target="_blank" rel="noopener noreferrer">
            <Icon name="play" /> YouTube에서 보기
          </a>
          <ConfirmButton
            label="YouTube 주소 바꾸기"
            className="k-tlink"
            title="YouTube 주소를 바꿀까요?"
            body="아래에서 새 주소를 넣어요."
            yes="네, 바꿀게요"
            action={clearYoutubeLink.bind(null, token)}
          />
        </>
      )}
      <ol className="k-yt-steps">
        <li>
          <b>영상을 휴대폰에 저장해요</b>
          <a className={`k-btn ${project.youtubeUrl ? "k-white" : "k-primary"}`} href={`/api/file/video/${project.id}?t=${t}&dl=1`} download>
            <Icon name="download" /> 영상 저장하기
          </a>
        </li>
        <li>
          <b>YouTube 앱에서 영상을 골라요</b>
          <span>
            <b>[＋]</b> → <b>[동영상]</b> → 저장한 영상
          </span>
        </li>
        <li>
          <b>제목을 하나 골라 붙여 넣어요</b>
          <div className="k-stack">
            {(pack.titles as string[]).map((x) => (
              <div key={x} className="k-copy-row">
                <span>{x}</span>
                <CopyButton text={x} />
              </div>
            ))}
          </div>
        </li>
        {pack.description && (
          <li>
            <b>설명을 붙여 넣어요</b>
            <div className="k-text" style={{ whiteSpace: "pre-wrap", maxHeight: 220, overflow: "auto" }}>{pack.description}</div>
            <div style={{ marginTop: 8 }}>
              <CopyButton text={pack.description} label="설명 복사" />
            </div>
          </li>
        )}
        <li>
          <b>‘일부 공개’로 올려요</b>
          <span>링크를 받은 사람만 볼 수 있어요.</span>
        </li>
        {!project.youtubeUrl && (
          <li>
            <b>링크를 여기에 붙여 넣어요</b>
            <span>
              <b>[공유]</b> → <b>[링크 복사]</b>
            </span>
            <YoutubeLinkForm action={saveYoutubeLink.bind(null, token)} />
          </li>
        )}
      </ol>
      <details className="k-fold">
        <summary>썸네일 (안 하셔도 돼요)</summary>
        <div className="k-stack">
          {thumbs.map((_, n) => (
            <div key={n}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/file/thumb/${project.id}-${n}?t=${t}`} alt={`썸네일 ${n + 1}`} loading="lazy" style={{ width: "100%", borderRadius: 12, display: "block" }} />
              <a className="k-btn k-white" href={`/api/file/thumb/${project.id}-${n}?t=${t}&dl=1`} download style={{ marginTop: 6 }}>
                <Icon name="download" /> 썸네일 {n + 1} 저장하기
              </a>
            </div>
          ))}
        </div>
      </details>
    </>,
  );
}
