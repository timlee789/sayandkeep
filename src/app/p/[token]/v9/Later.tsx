import Link from "next/link";
import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell, Waiting, type Back } from "@/components/v9/Shell";
import { Icon } from "@/components/v9/Icons";
import { ConfirmButton, SheetButton, Submit } from "@/components/v9/Client";
import { AutoRefresh } from "@/components/v9/Recorder";
import AssetUpload from "@/components/AssetUpload";
import SceneRecorder from "@/components/SceneRecorder";
import SceneUpload from "@/components/SceneUpload";
import { currentScenario } from "@/lib/scenario";
import { aiLeft, planIssues } from "@/lib/scenePlan";
import { CLIP_PACK, clipsCents, dollars } from "@/lib/customer";
import { LENGTHS, MAX_SEC, asKind, lengthFor, minutes, priceOf } from "@/lib/price";
import { LENGTH_SLACK_SEC, readSeconds, showMinutes, splitPoint } from "@/lib/story";
import { collectProgress, MAX_AI_REDOS } from "@/lib/collect";
import { FREE_VIDEO_FIXES, VIDEO_FIX_CENTS } from "@/lib/extras";
import { ExtraBar } from "@/components/v9/ExtraBar";
import { approveAsset, approveScenario, confirmScenePlan, removeSceneComment, sendSceneComments, setAiRefConsent, setNarrationVoice } from "../actions";
import {
  approveYoutube,
  buyAddon,
  lengthSplit,
  lengthUpgrade,
  chooseSceneV9,
  lengthShort,
  editDescription,
  howWasIt,
  likeVideo,
  pickThumb,
  pickTitle,
  redoPicture,
  retryYoutube,
  sceneComment,
  takeOutBroll,
  useShowingForScene,
  videoComment,
} from "../v9actions";
import { brollInVideo } from "@/lib/broll";
import { screenC } from "@/lib/talking";
import { WordsSheet } from "./Parts";
import { SceneFix } from "./SceneFix";
import { fixRunning } from "@/lib/sceneFix";
import { autoApproveAt, koDate, videoSentAt } from "@/lib/autoApprove";
import { KeepText, RememberScene } from "@/components/v9/Keep";
import { serviceTag } from "@/lib/services";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;
type SP = Record<string, string | string[] | undefined>;

/** Plain-word labels for the customer (design v1 §④: "성우 목소리", "그림으로 그리기"). */
const SHOW: Record<string, string> = {
  customer_media: "📷 보여 주신 사진",
  shoot_self: "🎥 제가 찍을게요",
  shoot_tim: "🎥 담당자가 찍어요",
  ai_image: "🖼 그림으로 그리기",
  ai_video: "🎞 움직이는 그림으로",
  title_card: "🔤 글자로 보여 주기",
};
const PICKS: [string, string, string][] = [
  ["ai_image", "🖼 그림으로 그려 주세요", "컴퓨터(AI)가 장면에 맞게 그려요"],
  ["customer_media", "📷 제 사진을 쓸게요", "보여 주신 사진이나 새로 올리는 사진"],
  ["shoot_self", "🎥 제가 찍을게요", "휴대폰으로 짧게 찍어 올려요"],
  ["ai_video", "🎞 움직이는 그림으로", "그림이 조금 움직여요"],
  ["title_card", "🔤 글자로 보여 주세요", "말씀이 글자로 나와요"],
];
const VOICES: [string, string, string][] = [
  ["typecast", "성우 목소리로 읽어 드려요 (추천)", "또박또박 듣기 좋게 읽어요"],
  ["self", "제 목소리로 직접 읽을게요", "장면마다 읽어서 녹음해요"],
  ["mix", "제 말과 성우 목소리를 섞어 주세요", "녹음하신 말씀을 넣고 나머지는 성우가"],
];

// --- ③ 장면 -------------------------------------------------------------------------

export async function ScenesStage({ token, found, who, sp, exit }: { token: string; found: Found; who: string; sp: SP; exit: string }) {
  const { project } = found;
  const frame = (children: React.ReactNode, foot?: React.ReactNode, back: Back = exit) => (
    <Shell who={who} service={serviceTag(found.project)} step={2} foot={foot} back={back} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      {children}
    </Shell>
  );

  // ③-0 글이 고르신 길이보다 길어요 (DEC-021 → DEC-039): a longer length for the difference / two stories / shorten
  if (project.status === "scenario_length") {
    const draft = await db.draft.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } });
    const paras = draft?.paragraphs ?? [];
    const sec = readSeconds(paras.map((p) => p.text).join(" "));
    const kind = asKind(project.videoKind);
    const target = project.targetSec;
    const fit = LENGTHS.find((l) => sec <= l + LENGTH_SLACK_SEC && l > target) ?? null;
    const [now, up] = await Promise.all([priceOf(kind, target), fit ? priceOf(kind, fit) : null]);
    const diff = up ? Math.max(0, up.cents - now.cents) : 0;
    const split = splitPoint(paras, target + LENGTH_SLACK_SEC);
    const canSplit = Boolean(project.accountId) && split.cut < paras.length;
    const restLen = lengthFor(split.restSec) ?? MAX_SEC;
    const restPrice = canSplit ? await priceOf(kind, restLen) : null;
    return frame(
      <>
        <h1>이야기가 고르신 길이보다 길어요</h1>
        <p>
          글을 그대로 영상으로 만들면 <b>대략 {showMinutes(sec)}</b>이에요. 고르신 길이는 <b>{minutes(target)}분까지</b>예요.
        </p>
        <div className="k-stack" style={{ marginTop: 14 }}>
          {fit && project.accountId && (
            <form action={lengthUpgrade.bind(null, token, fit)}>
              <button className="k-pick">
                {project.paidAt ? (diff ? `${dollars(diff)} 더 내고 ` : "") : ""}
                {minutes(fit)}분까지로 늘릴게요
                <small>
                  {project.paidAt ? "이미 내신 값과의 차액만 내요." : `마지막에 영상 값(${dollars(up!.cents)})과 함께 내요.`} 글은 그대로 다 넣고, 그림도 길이만큼 더 넣어 드려요.
                </small>
              </button>
            </form>
          )}
          {canSplit && (
            <form action={lengthSplit.bind(null, token)}>
              <button className="k-pick">
                두 편으로 나눌게요
                <small>
                  앞부분(대략 {showMinutes(split.firstSec)})은 이 이야기로 지금 만들고, 뒷부분(대략 {showMinutes(split.restSec)})은 새 이야기로 따로 만들어요. 새 이야기는
                  ‘내 이야기’에서 {minutes(restLen)}분 값 {dollars(restPrice!.cents)}을 내시면 시작해요.
                </small>
              </button>
            </form>
          )}
          <form action={lengthShort.bind(null, token)}>
            <button className="k-pick">
              {minutes(target)}분으로 줄여 주세요
              <small>중요한 이야기를 남기고 줄여요. 줄인 장면을 먼저 보여 드려요. 돈은 더 들지 않아요.</small>
            </button>
          </form>
          {!project.accountId && <p className="k-mute">더 길게 만들고 싶으시면 [도움]을 눌러 담당자에게 말씀해 주세요.</p>}
        </div>
        {!fit && (
          <p className="k-mute k-small" style={{ marginTop: 14 }}>
            영상 한 편은 {minutes(MAX_SEC)}분까지 만들어요. 그보다 긴 이야기는 두 편으로 나누거나 줄여서 만들어요.
          </p>
        )}
      </>,
    );
  }

  // ③-1 영상 장면 보기: one scene a page
  if (project.status === "scenario_customer_review") {
    const sc = await currentScenario(project.id);
    if (!sc) return frame(<Waiting title="장면을 준비하고 있어요" />);
    const scenes = sc.scenes;
    const comments = await db.scenarioComment.findMany({ where: { scenarioId: sc.id, status: "new" }, orderBy: { createdAt: "asc" } });
    const i = Math.min(Math.max(Number(sp.s ?? 0) || 0, 0), scenes.length);
    const remember = <RememberScene token={token} pid={project.id} at={sp.s !== undefined ? i : null} />;
    if (i === scenes.length) {
      return frame(
        <>
          {remember}
          <h1>{scenes.length}장면 모두 보셨어요</h1>
          {comments.length ? (
            <>
              <p>고칠 곳이 {comments.length}개 있어요.</p>
              {comments.map((c) => {
                const n = scenes.findIndex((s) => s.id === c.sceneId);
                return (
                  <div key={c.id} className="k-warn" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span>{n >= 0 ? `장면 ${n + 1}: ` : "전체: "}{c.text}</span>
                    <form action={removeSceneComment.bind(null, token, c.id)}>
                      <button className="k-link">지우기</button>
                    </form>
                  </div>
                );
              })}
            </>
          ) : (
            <p>고칠 곳이 없으면 이대로 정하시면 돼요.</p>
          )}
          <Link className="k-link" href={`/p/${token}?s=0`} style={{ display: "block", marginTop: 12 }}>처음 장면부터 다시 보기</Link>
        </>,
        comments.length ? (
          <form action={sendSceneComments.bind(null, token)}>
            <Submit>고칠 곳 {comments.length}개 보내기</Submit>
          </form>
        ) : (
          <ConfirmButton
            label="이대로 정할게요"
            title="이 장면들로 정할까요?"
            body="정하시면 장면마다 보여 줄 것을 함께 정해요."
            yes="네, 정할게요"
            action={approveScenario.bind(null, token)}
          />
        ),
        `/p/${token}?s=${scenes.length - 1}`,
      );
    }
    const s = scenes[i];
    const mine = comments.filter((c) => c.sceneId === s.id);
    return frame(
      <>
        {remember}
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 14 }}>
          <b>장면 {i + 1} / {scenes.length}</b>
          <span className="k-mute">{s.durationSec}초쯤</span>
        </div>
        <p className="k-label">보이는 것</p>
        <div className="k-text">{s.visual}</div>
        <p className="k-label">들리는 말</p>
        <div className="k-text">{s.narration.trim() ? `“${s.narration}”` : <span className="k-mute">(말 없이 음악만 나와요)</span>}</div>
        {mine.map((c) => (
          <p key={c.id} className="k-warn">고칠 곳: {c.text}</p>
        ))}
      </>,
      <div className="k-row">
        <WordsSheet token={token} pid={project.id} label="✎ 고칠래요" title="이 장면을 어떻게 고칠까요?" act={sceneComment.bind(null, token, s.id)} />
        <Link className="k-btn k-primary" href={`/p/${token}?s=${i + 1}`}>
          {i + 1 < scenes.length ? "좋아요, 다음" : "다 봤어요"}
        </Link>
      </div>,
      i > 0 ? `/p/${token}?s=${i - 1}` : exit,
    );
  }

  // ③-2 장면마다 보여 줄 것
  if (project.status === "scene_planning") {
    const [sc, showings, voiceChosen, hasVoice, issues] = await Promise.all([
      db.scenario.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" }, include: { scenes: { orderBy: { order: "asc" } } } }),
      db.showing.findMany({ where: { projectId: project.id }, orderBy: { createdAt: "asc" } }),
      db.event.count({ where: { projectId: project.id, type: "narration_voice" } }),
      db.telling.count({ where: { projectId: project.id, kind: "voice", part: "story", excluded: false } }),
      planIssues(project.id),
    ]);
    if (!sc) return frame(<Waiting title="장면을 준비하고 있어요" />);

    // question 1: whose voice
    if (!voiceChosen || sp.voice === "1") {
      return frame(
        <>
          <h1>영상 속 목소리는 누구 목소리로 할까요?</h1>
          {VOICES.filter(([v]) => v !== "mix" || hasVoice).map(([v, t, sub]) => (
            <form key={v} action={setNarrationVoice.bind(null, token, v)}>
              <button className={`k-pick${voiceChosen && project.narrationVoice === v ? " on" : ""}`}>
                {t}
                <small>{sub}</small>
              </button>
            </form>
          ))}
          {voiceChosen > 0 && <Link className="k-btn k-white" href={`/p/${token}`} style={{ marginTop: 12 }}>장면 목록으로</Link>}
        </>,
        undefined,
        voiceChosen ? `/p/${token}` : exit,
      );
    }

    // one scene: [바꾸기]
    const scene = typeof sp.scene === "string" ? sc.scenes.find((x) => x.id === sp.scene) : undefined;
    if (scene) {
      const n = sc.scenes.indexOf(scene) + 1;
      const usedIds = (scene.choiceShowingIds as string[] | null) ?? [];
      const photoIds = usedIds.length ? usedIds : ((scene.showingIds as string[] | null) ?? []);
      const hasPhoto = project.aiRefConsent !== false && photoIds.some((id) => showings.some((x) => x.id === id && x.familyOk !== false && x.mime.startsWith("image/")));
      const left = await aiLeft(project.id, scene.id);
      const full = (c: string) => scene.choice !== c && ((c === "ai_image" && left.images <= 0) || (c === "ai_video" && left.videos <= 0));
      const count = (c: string) =>
        c === "ai_image" ? ` · ${left.imageMax}장 중 ${Math.max(0, left.images)}장 남음` : c === "ai_video" ? ` · ${left.videoMax}개 중 ${Math.max(0, left.videos)}개 남음` : "";
      return frame(
        <>
          <b style={{ display: "block", marginTop: 14 }}>장면 {n}</b>
          <div className="k-text">{scene.visual}</div>
          <p style={{ fontWeight: 700, marginTop: 14 }}>어떻게 보여 드릴까요?</p>
          {PICKS.map(([c, t, plain]) => {
            // Tim 2026-12-03: with a photo, AI starts from it — say so (it used to sound like a new drawing)
            const sub = hasPhoto && c === "ai_video" ? "보여 주신 사진이 조금 움직여요" : hasPhoto && c === "ai_image" ? "보여 주신 사진을 그림으로 다시 그려요" : plain;
            return (
            <form key={c} action={chooseSceneV9.bind(null, token, scene.id, c)}>
              <button className={`k-pick${scene.choice === c ? " on" : ""}`} disabled={full(c)} style={full(c) ? { opacity: 0.5 } : undefined}>
                {t}
                <small>
                  {full(c) ? (c === "ai_image" ? `그림 ${left.imageMax}장을 다 쓰셨어요` : `움직이는 장면 ${left.videoMax}개를 다 쓰셨어요`) : `${sub}${count(c)}`}
                </small>
              </button>
            </form>
            );
          })}
          {(full("ai_video") || sp.full === "ai_video") && project.accountId && (
            <form action={buyAddon.bind(null, token, "clips")}>
              <button className="k-btn k-white">🎞 움직이는 장면 {CLIP_PACK}개 더 받기 · {dollars(clipsCents())}</button>
            </form>
          )}
          {showings.some((x) => x.mime.startsWith("image/")) && (
            <>
              <p className="k-label">보여 주신 사진 중에서 고르기</p>
              <div className="k-row">
                {showings
                  .filter((x) => x.mime.startsWith("image/"))
                  .map((x) => (
                    <form key={x.id} action={useShowingForScene.bind(null, token, scene.id, x.id)}>
                      <button style={{ width: "100%", border: usedIds.includes(x.id) ? "4px solid var(--teal)" : "2px solid var(--line)", borderRadius: 14, padding: 0, overflow: "hidden", background: "#fff" }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/api/file/showing/${x.id}?t=${encodeURIComponent(token)}`} alt="보여 주신 사진" style={{ width: "100%", height: 120, objectFit: "cover", display: "block" }} />
                      </button>
                    </form>
                  ))}
              </div>
            </>
          )}
          <div style={{ marginTop: 12 }}>
            <SceneUpload token={token} sceneId={scene.id} />
          </div>
          <p className="k-mute k-small" style={{ marginTop: 8 }}>사진을 고르시면 이 영상에 써도 된다고 허락하신 걸로 할게요.</p>
        </>,
        <Link className="k-btn k-white" href={`/p/${token}`}>장면 목록으로</Link>,
        `/p/${token}`,
      );
    }

    // the list: "저희가 장면마다 골라 두었어요"
    const counts = await aiLeft(project.id);
    const needRef = issues.some((x) => x.includes("참고"));
    const firstIssue = issues.find((x) => !x.includes("참고"));
    return frame(
      <>
        <h1>저희가 장면마다 골라 두었어요</h1>
        <p className="k-mute" style={{ margin: 0 }}>바꾸고 싶은 장면만 누르세요.</p>
        <div className="k-history">
          <span>목소리: {VOICES.find(([v]) => v === project.narrationVoice)?.[1].replace(" (추천)", "") ?? "성우"}</span>
          <Link className="k-link" href={`/p/${token}?voice=1`}>바꾸기</Link>
        </div>
        <p className="k-mute k-small" style={{ margin: "4px 0 0" }}>
          그림 {counts.imageMax - counts.images}/{counts.imageMax}장 · 움직이는 장면 {counts.videoMax - counts.videos}/{counts.videoMax}개 썼어요
        </p>
        {sc.scenes.map((s, i) => (
          <div key={s.id} className="k-scene">
            <div>
              <b>장면 {i + 1}</b>
              <div>{s.visual.length > 40 ? `${s.visual.slice(0, 40)}…` : s.visual}</div>
              <div className="k-mute">{s.choice ? SHOW[s.choice] ?? s.choice : "아직 안 골랐어요"}</div>
            </div>
            <Link className="k-btn k-white" style={{ minHeight: 48, width: "auto", padding: "8px 12px", fontSize: "calc(var(--fs) * .75)" }} href={`/p/${token}?scene=${s.id}`}>
              바꾸기
            </Link>
          </div>
        ))}
        {needRef && (
          <div className="k-q" style={{ marginTop: 16 }}>
            보여 주신 사진으로 그림과 움직이는 장면을 만들어도 될까요? 사진 속 얼굴이 그대로 나와요.
            <div className="k-row" style={{ marginTop: 10 }}>
              <form action={setAiRefConsent.bind(null, token, false)}>
                <button className="k-btn k-white">쓰지 말아 주세요</button>
              </form>
              <form action={setAiRefConsent.bind(null, token, true)}>
                <button className="k-btn k-primary">써도 돼요</button>
              </form>
            </div>
          </div>
        )}
        {firstIssue && <p className="k-warn">{firstIssue}</p>}
      </>,
      issues.length ? undefined : (
        <ConfirmButton
          label="이렇게 정할게요"
          title="이렇게 정할까요?"
          body="그림은 저희가 만들고, 다 되면 먼저 보여 드릴게요."
          yes="네, 정할게요"
          action={confirmScenePlan.bind(null, token)}
        />
      ),
      `/p/${token}?voice=1`,
    );
  }

  return frame(<Waiting title="잠시만 기다려 주세요" body="담당자가 확인하고 있어요." />);
}

// --- ④ 영상 -------------------------------------------------------------------------

export async function VideoStage({ token, found, who, exit }: { token: string; found: Found; who: string; exit: string }) {
  const { project } = found;
  const frame = (children: React.ReactNode, foot?: React.ReactNode) => (
    <Shell who={who} service={serviceTag(found.project)} step={3} foot={foot} back={exit} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      {children}
    </Shell>
  );
  const video = <video className="k-video" src={`/api/file/video/${project.id}?t=${encodeURIComponent(token)}`} controls playsInline />;

  if (project.status === "video_customer_review") {
    const sent = project.making === "v4" ? await videoSentAt(project.id) : null;
    // DEC-043: the first video fix is free, then $1 each (charged once at the end)
    const videoFixes = project.steps7 ? await db.event.count({ where: { projectId: project.id, type: "video_comment" } }) : 0;
    // screen C (C4b): the photos and AI pictures in this video — each can be taken out, free (design §4-1)
    const c = screenC(project);
    const inVideo = c ? await brollInVideo(project.id) : [];
    const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
    const thumb = (r: (typeof inVideo)[number]["row"]) =>
      r.kind === "ai" ? `/api/file/broll/${r.id}?t=${encodeURIComponent(token)}` : `/api/file/showing/${r.showingId}?t=${encodeURIComponent(token)}`;
    return frame(
      <>
        <h1>영상이 나왔어요</h1>
        <p className="k-mute" style={{ margin: 0 }}>끝까지 보시고 괜찮으시면 [좋아요]를 눌러 주세요.</p>
        {project.steps7 && (
          <ExtraBar rule={videoFixes < FREE_VIDEO_FIXES ? `${FREE_VIDEO_FIXES}번 무료 · 그 뒤 ${dollars(VIDEO_FIX_CENTS)}` : `한 번에 ${dollars(VIDEO_FIX_CENTS)} · 완성 때 받아요`} cents={project.extraCents} accountId={project.accountId} />
        )}
        {project.making === "v4" && !project.steps7 && (
          <p className="k-note">
            그림 속 주인공은 고객님을 참고해 그린 인물이에요. 마음에 걸리는 장면이 있으면 [고칠 곳 말하기]를 누르고 말씀해 주세요.
            {sent && (
              <>
                <br />
                <b style={{ display: "inline", fontSize: "inherit" }}>{koDate(autoApproveAt(sent))}</b>까지 말씀이 없으시면 좋다고 보고 마무리해요.
              </>
            )}
          </p>
        )}
        {video}
        {project.steps7 && sent && (
          <p className="k-mute k-small" style={{ textAlign: "center", marginTop: 8 }}>
            {koDate(autoApproveAt(sent))}까지 말씀이 없으시면 좋다고 보고 마무리해요.
          </p>
        )}
        {inVideo.length > 0 && (
          <div className="k-card" style={{ display: "grid", gap: 8, marginTop: 12 }}>
            <b>영상에 들어간 사진과 그림 {inVideo.length}장</b>
            <p className="k-mute k-small" style={{ margin: 0 }}>마음에 안 드는 것은 뺄 수 있어요. 돈은 들지 않아요.</p>
            <SheetButton label="사진·그림 빼기" closeOnSubmit>
              <h3>뺄 것을 골라 주세요</h3>
              <form action={takeOutBroll.bind(null, token)} className="k-stack">
                {inVideo.map(({ row, at }) => (
                  <label key={row.id} style={{ display: "grid", gridTemplateColumns: "28px 112px 1fr", gap: 10, alignItems: "center" }}>
                    <input type="checkbox" name="b" value={row.id} style={{ width: 24, height: 24 }} />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={thumb(row)} alt="" style={{ width: 112, height: 63, objectFit: "cover", borderRadius: 8, background: "#f3f1ee" }} />
                    <span>
                      {row.kind === "ai" ? (row.label ?? "그림") : "보내 주신 사진"}
                      <span className="k-mute k-small"> ({clock(at)})</span>
                    </span>
                  </label>
                ))}
                <p className="k-mute k-small" style={{ margin: 0 }}>뺀 자리에는 말하는 모습이 나와요. 영상을 다시 붙이는 데 몇 분 걸려요.</p>
                <Submit>고른 것 빼고 영상 다시 만들기</Submit>
              </form>
            </SheetButton>
          </div>
        )}
      </>,
      <>
        {/* B1·C1 (Tim 2026-12-13): every video can be fixed here — pictures by the AI, subtitles, names and faces by Tim */}
        <WordsSheet
          token={token}
          pid={project.id}
          label={project.steps7 ? "🎤 고칠 곳" : "고칠 곳 말하기"}
          title="어디를 어떻게 고칠까요?"
          hint={c ? "예: 자막의 ‘김철수’를 ‘김철호’로 / 1분쯤에서 입 모양이 이상해요" : project.steps7 ? "예: 3번 장면 그림을 더 밝게 / 자막의 ‘김철수’를 ‘김철호’로" : "예: 세 번째 장면 그림을 더 밝게"}
          act={videoComment.bind(null, token)}
        />
        <form action={likeVideo.bind(null, token)}>
          <Submit>좋아요</Submit>
        </form>
      </>,
    );
  }
  if (project.status === "youtube_preparing") {
    return frame(<><AutoRefresh /><Waiting title="영상을 마무리하고 있어요" body="1분이면 돼요." /></>);
  }
  if (project.status === "youtube_failed") {
    return frame(
      <>
        <Waiting icon="🙏" title="담당자가 확인하고 있어요" />
        <form action={retryYoutube.bind(null, token)}>
          <Submit className="k-btn k-white">다시 해 보기</Submit>
        </form>
      </>,
    );
  }
  if (project.status === "youtube_review") {
    const pack = await db.youtubePack.findUniqueOrThrow({ where: { projectId: project.id } });
    const titles = (pack.titles as string[]) ?? [];
    const thumbs = (pack.thumbs as string[]) ?? [];
    return frame(
      <>
        <h1>YouTube에 올릴 준비를 했어요</h1>
        <p className="k-label">썸네일 (하나 고르세요)</p>
        <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 8 }}>
          {thumbs.map((_, n) => (
            <form key={n} action={pickThumb.bind(null, token, n)}>
              <button style={{ width: "100%", padding: 0, borderRadius: 14, overflow: "hidden", border: pack.thumb === n ? "5px solid var(--teal)" : "2px solid var(--line)" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/file/thumb/${project.id}-${n}?t=${encodeURIComponent(token)}`} alt={`썸네일 ${n + 1}`} style={{ width: "100%", display: "block" }} />
              </button>
            </form>
          ))}
        </div>
        <p className="k-label">제목 (하나 고르세요)</p>
        {titles.map((t) => (
          <form key={t} action={pickTitle.bind(null, token, t)}>
            <button className={`k-pick${pack.title === t ? " on" : ""}`}>{t}</button>
          </form>
        ))}
        {pack.title && !titles.includes(pack.title) && <div className="k-pick on">{pack.title}</div>}
        <div style={{ marginTop: 10 }}>
          <WordsSheet token={token} pid={project.id} label="🎤 제목을 제가 말할게요" title="제목을 말씀해 주세요" act={pickTitle.bind(null, token)} />
        </div>
        <p className="k-label">설명</p>
        <div className="k-text" style={{ whiteSpace: "pre-wrap" }}>{pack.description}</div>
        <SheetButton label="✎ 설명 고칠래요" closeOnSubmit>
          <h3>설명을 고쳐 주세요</h3>
          <form action={editDescription.bind(null, token)} className="k-stack">
            <KeepText k={`${project.id}:description`} defaultValue={pack.description} />
            <Submit>고쳤어요</Submit>
          </form>
        </SheetButton>
      </>,
      <ConfirmButton label="이대로 좋아요" title="이대로 정할까요?" body="썸네일, 제목, 설명을 이대로 YouTube에 올릴 준비를 해요." yes="네, 좋아요" action={approveYoutube.bind(null, token)} />,
    );
  }
  if (project.status === "done") {
    const asked = await db.feedback.count({ where: { projectId: project.id } });
    return frame(
      <>
        <div className="k-wait" style={{ paddingTop: 10 }}>
          <div className="k-wait-ic" aria-hidden><Icon name="check" /></div>
          <h1>모두 준비됐어요</h1>
          <p>영상과 YouTube에 올릴 것이 모두 준비됐어요. 담당자가 파일을 전해 드릴게요. 함께해 주셔서 고맙습니다.</p>
        </div>
        {video}
        {!asked && (
          <div className="k-q" style={{ marginTop: 16 }}>
            해 보시니 어떠셨어요?
            <div className="k-stack" style={{ marginTop: 10 }}>
              {[
                [3, "쉬웠어요"],
                [2, "보통이에요"],
                [1, "어려웠어요"],
              ].map(([n, t]) => (
                <form key={n} action={howWasIt.bind(null, token, n as number)}>
                  <button className="k-btn k-white">{t}</button>
                </form>
              ))}
            </div>
          </div>
        )}
        <Link className="k-btn k-white" href="/my" style={{ marginTop: 16 }}>내 영상으로</Link>
      </>,
    );
  }

  // collecting_assets: one task at a time (design v1 §④)
  const p = await collectProgress(project.id);
  if (!p) return frame(<Waiting title="잠시만요" body="장면 계획을 다시 확인하고 있어요." />);
  const { rows, done, total } = p;
  type Task = { key: string; n: number; node: React.ReactNode };
  const tasks: Task[] = [];
  rows.forEach((r, i) => {
    const s = r.scene;
    const v = r.latestVisual;
    if (r.visual === "review" && v) {
      const url = (id: string) => `/api/file/asset/${id}?t=${encodeURIComponent(token)}`;
      const limit = (
        <WordsSheet token={token} pid={project.id} label="마음에 안 들어요" title="어떤 점이 마음에 안 드세요?" hint="담당자가 보고 연락드릴게요." act={redoPicture.bind(null, token, v.id)} />
      );
      tasks.push({
        key: `v${s.id}`,
        n: i,
        node: v.mime.startsWith("image/") ? (
          // Feature A (설계 v2 2절): A1 그림 확인 → 동그라미 + 말 → 그곳만 고침 → A6 전/후
          <SceneFix
            key={v.id}
            token={token}
            pid={project.id}
            assetId={v.id}
            sceneNo={i + 1}
            src={url(v.id)}
            caption={s.narration || s.visual}
            redosLeft={Math.max(0, MAX_AI_REDOS - r.redos)}
            before={v.parentAssetId ? url(v.parentAssetId) : undefined}
            fixed={v.parentAssetId ? { plan: v.editPlan, mark: v.mark as { cx: number; cy: number; rx: number; ry: number } | null } : undefined}
            limit={limit}
          />
        ) : (
          <>
            <p style={{ fontWeight: 700 }}>장면 {i + 1} 영상이 나왔어요. 괜찮으세요?</p>
            <video className="k-video" src={url(v.id)} controls playsInline />
            <p className="k-mute">{s.visual}</p>
            <div className="k-row" style={{ marginTop: 10 }}>
              {r.redos < MAX_AI_REDOS ? (
                <WordsSheet token={token} pid={project.id} label="다시 만들어 주세요" title="어떻게 바꿀까요?" hint="예: 더 천천히 · 가게 앞이 보이게" act={redoPicture.bind(null, token, v.id)} />
              ) : (
                limit
              )}
              <form action={approveAsset.bind(null, token, v.id)}>
                <Submit>좋아요</Submit>
              </form>
            </div>
          </>
        ),
      });
    }
    if (r.visual === "waiting_customer" && (s.choice === "shoot_self" || s.choice === "customer_media")) {
      tasks.push({
        key: `s${s.id}`,
        n: i,
        node: (
          <>
            <p style={{ fontWeight: 700 }}>{s.choice === "shoot_self" ? `장면 ${i + 1}을 찍어 주세요` : `장면 ${i + 1}에 쓸 사진을 올려 주세요`}</p>
            <div className="k-text">{s.shotGuide || s.visual}</div>
            <div style={{ marginTop: 10 }}>
              <AssetUpload token={token} sceneId={s.id} kind="visual" accept="image/*,video/*" label={s.choice === "shoot_self" ? "📷 찍은 것 올리기" : "📷 사진 올리기"} primary />
            </div>
          </>
        ),
      });
    }
    if (r.narrationBy === "customer" && !r.narrationAsset) {
      tasks.push({
        key: `n${s.id}`,
        n: i,
        node: (
          <>
            <p style={{ fontWeight: 700 }}>장면 {i + 1}에서 읽을 말이에요</p>
            <div className="k-text" style={{ fontSize: "calc(var(--fs) * 1.25)", fontWeight: 600 }}>{s.narration}</div>
            <div style={{ marginTop: 10 }}>
              <SceneRecorder token={token} sceneId={s.id} />
            </div>
          </>
        ),
      });
    }
  });
  const dots = (
    <div className="k-mini" aria-label={`장면 ${total}개 중 ${done}개 준비`}>
      {rows.map((_, i) => (
        <span key={i} className={i < done ? "done" : ""}>&nbsp;</span>
      ))}
    </div>
  );
  // A5 기다림: a fix is being made on the RTX 5090 (fast LoRA, usually under 30 s)
  const fixing = await fixRunning(rows.map((r) => r.scene.id));
  const fixNote = fixing.length > 0 && (() => {
    const no = rows.findIndex((r) => r.scene.id === fixing[0].sceneId) + 1;
    return { no, slow: fixing[0].slow };
  })();
  if (!tasks.length && fixNote) {
    return frame(
      <>
        <AutoRefresh every={2000} />
        <Waiting icon="🖌️" title={`장면 ${fixNote.no} 그림을 고치고 있어요`} body={fixNote.slow ? "조금 더 걸려요. 다 되면 이 화면에 보여 드려요." : "잠깐만요. 30초 안에 보여 드려요."} />
        {dots}
      </>,
    );
  }
  if (!tasks.length) {
    return frame(
      <>
        <AutoRefresh every={15000} />
        <Waiting title="지금은 하실 일이 없어요" body={`그림과 목소리를 만들고 있어요 (장면 ${total}개 중 ${done}개 준비). 다 되면 영상으로 엮어 보여 드릴게요.`} />
        {dots}
      </>,
    );
  }
  return frame(
    <>
      {fixNote && <AutoRefresh every={5000} />}
      {fixNote && <p className="k-note">장면 {fixNote.no} 그림을 고치고 있어요. {fixNote.slow ? "조금 더 걸려요." : "30초 안에 보여 드려요."} 다른 장면을 먼저 보셔도 돼요.</p>}
      <h1>할 일 {tasks.length}개 남았어요</h1>
      <p className="k-mute" style={{ margin: 0 }}>장면 {total}개 중 {done}개 준비</p>
      {dots}
      <div className="k-card">{tasks[0].node}</div>
    </>,
  );
}
