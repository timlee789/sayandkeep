import { Icon } from "@/components/v9/Icons";
import Link from "next/link";
import { db } from "@/lib/db";
import { isAdmin, type resolveToken } from "@/lib/access";
import { Shell } from "@/components/v9/Shell";
import { ConfirmButton, CopyButton, ShareButton, Submit, YoutubeLinkForm } from "@/components/v9/Client";
import { AutoRefresh } from "@/components/v9/Recorder";
import { collectProgress, MAX_AI_REDOS } from "@/lib/collect";
import { MAX_FIXING, MAX_PICTURE_FIXES, PICTURE_FIX_CENTS, pictureFixes } from "@/lib/extras";
import { ExtraBar } from "@/components/v9/ExtraBar";
import { dollars } from "@/lib/customer";
import { customerVoice } from "@/lib/reader";
import { PART_SCENES, partsOk, pictureParts, picturesUnseen, picturesViewed } from "@/lib/pictures";
import { fixRunning } from "@/lib/sceneFix";
import { DIFFERENT_DAYS, KEEP_FILES_DAYS, koWhen as when, PICTURE_HOURS, stillBefore, UNSEEN_FREE_SCENES } from "@/lib/texts";
import { changeStock, clearYoutubeLink, nextStock, okPictures, okPicturesPart, redoPicture, reportDifferent, saveYoutubeLink } from "../v9actions";
import { BackgroundPhoto, WordsSheet } from "./Parts";
import { SceneFix } from "./SceneFix";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;
type SP = Record<string, string | string[] | undefined>;

const DAY = 24 * 3600 * 1000;

/**
 * Tim 2026-12-04 (설계 그림먼저확인 v2): all scene pictures on one page. Tapping one opens the
 * same fix screen as before (circle + words, twice per scene); [이 그림들로 영상 만들어 주세요]
 * approves them all. No answer for PICTURE_HOURS (48): the pictures are used as they are (picturesTick).
 * DEC-042 D5: opening this page is recorded (not when Tim looks from the admin side), so the
 * worker can send a reminder after 24 hours and Tim can call.
 */
export async function PicturesStage({ token, found, who, sp, exit }: { token: string; found: Found; who: string; sp: SP; exit: string }) {
  const { project } = found;
  if (!(await isAdmin())) await picturesViewed(project.id, project.picturesAt);
  const frame = (children: React.ReactNode, foot?: React.ReactNode, back?: string) => (
    <Shell who={who} step={3} foot={foot} back={back ?? exit} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      {children}
    </Shell>
  );
  const p = await collectProgress(project.id);
  if (!p) return frame(<p>잠시만요.</p>);
  const url = (id: string) => `/api/file/asset/${id}?t=${encodeURIComponent(token)}`;
  const list = `/p/${token}`;
  // Tim 2026-12-07: more than 10 scenes → shown and approved 10 at a time, the rest on the next page
  const parts = pictureParts(p.rows);
  const partOf = (sceneNo: number) => parts.findIndex((x) => x.includes(sceneNo - 1)) + 1;
  const backTo = (sceneNo: number) => (parts.length > 1 ? `${list}?part=${partOf(sceneNo)}` : list);
  const fixing = await fixRunning(p.rows.map((r) => r.scene.id));
  const fixingScene = (id: string) => fixing.some((f) => f.sceneId === id);
  // Tim 2026-12-07: the free fixes belong to the whole story (1 for every 5 scenes); 2 scenes fixed at a time
  const fx = project.steps7 ? await pictureFixes(project.id) : null;
  // A4 (Tim 2026-12-13): a pilot customer pays nothing — never "$1"
  const { isPilotFree } = await import("@/lib/customer");
  const pilot = await isPilotFree(project.accountId);
  const freeLeft = pilot ? Math.max(1, fx?.freeLeft ?? 0) : (fx?.freeLeft ?? 0);
  const fixFull = Boolean(project.steps7) && fixing.length >= MAX_FIXING;
  const priceLine = (verb: string) =>
    pilot ? "시범 기간이라 고치기는 모두 무료예요." : freeLeft > 0 ? `무료 고치기가 ${freeLeft}번 남았어요 (이야기 전체).` : `더 ${verb} 한 번에 ${dollars(PICTURE_FIX_CENTS)} · 완성 때 한 번에 받아요.`;
  const saying = (s: (typeof p.rows)[number]["scene"]) => (s.sound === "original" ? s.originalQuote : s.narration) || "";

  // One picture: the fix screen
  const n = Number(Array.isArray(sp.scene) ? sp.scene[0] : sp.scene);
  const open = Number.isInteger(n) ? p.rows[n - 1] : undefined;
  if (open && open.latestVisual && open.visual === "review" && open.latestVisual.source !== "customer" && !fixingScene(open.scene.id) && !fixFull) {
    const v = open.latestVisual;
    // Tim 2026-12-07: a Pixabay background (내가 들어가는 영상) — no circling: another one, or what they want
    if (v.tool === "Pixabay") {
      const left = Math.max(0, MAX_PICTURE_FIXES - open.redos);
      return frame(
        <>
          <h1>장면 {n} 배경</h1>
          <video className="k-kind-video" src={url(v.id)} autoPlay muted loop playsInline controls />
          {saying(open.scene) && <p className="k-mute" style={{ margin: "10px 0 0" }}>{saying(open.scene)}</p>}
          <p className="k-mute k-small" style={{ margin: "6px 0 0" }}>
            {priceLine("바꾸면")}
          </p>
          <div className="k-stack" style={{ marginTop: 16 }}>
            <Link href={backTo(n)} className="k-btn k-primary">
              이 화면 좋아요
            </Link>
            {left > 0 ? (
              <>
                <form action={nextStock.bind(null, token, v.id)}>
                  <Submit className="k-btn k-white">다른 화면으로 바꿔 주세요</Submit>
                </form>
                <WordsSheet token={token} pid={project.id} label="이런 화면으로 바꿔 주세요" title="어떤 화면이면 좋을까요?" hint="예: 해 질 녘 바다, 비 오는 창밖" act={changeStock.bind(null, token, v.id)} />
              </>
            ) : (
              <p className="k-mute k-small">이 장면은 바꾸기를 다 쓰셨어요. 담당자가 연락드릴게요.</p>
            )}
          </div>
        </>,
        undefined,
        backTo(n),
      );
    }
    return frame(
      <SceneFix
        key={v.id}
        token={token}
        pid={project.id}
        assetId={v.id}
        sceneNo={n}
        src={url(v.id)}
        caption={saying(open.scene)}
        redosLeft={Math.max(0, (project.steps7 ? MAX_PICTURE_FIXES : MAX_AI_REDOS) - open.redos)}
        extraNote={
          project.steps7 ? priceLine("고치면") : undefined
        }
        before={v.parentAssetId ? url(v.parentAssetId) : undefined}
        fixed={v.parentAssetId ? { plan: v.editPlan, mark: v.mark as { cx: number; cy: number; rx: number; ry: number } | null } : undefined}
        okHref={backTo(n)}
        // Tim 2026-12-11: [고치기 · $0.50] → straight to "어떻게 고칠까요?" (말로 하기 / 글로 쓰기), no [좋아요] step
        opening={project.steps7 ? "whole" : undefined}
        limit={
          <WordsSheet token={token} pid={project.id} label="마음에 안 들어요" title="어떤 점이 마음에 안 드세요?" hint="담당자가 보고 연락드릴게요." act={redoPicture.bind(null, token, v.id)} />
        }
      />,
      undefined,
      backTo(n),
    );
  }

  const until = project.picturesAt ? new Date(project.picturesAt.getTime() + PICTURE_HOURS * 3600 * 1000) : null;
  const okParts = parts.length > 1 ? await partsOk(project.id, project.picturesAt) : [];
  const asked = Number(Array.isArray(sp.part) ? sp.part[0] : sp.part);
  const firstOpen = parts.findIndex((_, k) => !okParts.includes(k + 1)) + 1 || parts.length;
  const part = parts.length > 1 ? (Number.isInteger(asked) && asked >= 1 && asked <= parts.length ? asked : firstOpen) : 1;
  const inPart = new Set(parts[part - 1] ?? p.rows.map((_, k) => k));
  const allBefore = parts.slice(0, -1).every((_, k) => okParts.includes(k + 1));
  const moving = p.rows.filter((r) => r.scene.choice === "ai_video" && r.latestVisual?.source !== "customer").length;
  // DEC-038 ②: the person card (the customer's photo on white) is shown with the backgrounds
  const talking = project.videoKind === "talking";
  // the customer's own recording, or a narrator (typecast): the words below say whose voice the person speaks with
  const voiceWord = customerVoice(project.narrationVoice) ? "고객님 목소리" : "성우 목소리";
  const card = talking
    ? await db.sceneAsset.findFirst({ where: { kind: "card", status: "ok", scene: { scenario: { projectId: project.id, status: "approved" } } }, orderBy: { createdAt: "desc" } })
    : null;
  return frame(
    <>
      {fixing.length > 0 && <AutoRefresh every={4000} />}
      <h1>{talking ? "배경 영상과 말하는 모습이 나왔어요" : "장면 그림이 나왔어요"}</h1>
      {card && (
        <div className="k-card" style={{ display: "flex", gap: 12, alignItems: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url(card.id)} alt="말하는 모습으로 만들 사진" style={{ width: 112, height: 112, objectFit: "cover", objectPosition: "top", borderRadius: 14, background: "#fff" }} />
          <span>
            <b style={{ display: "block" }}>말하는 모습</b>
            <span className="k-mute k-small">이 모습이 영상 오른쪽 아래에서 {voiceWord}에 맞춰 말해요. 고칠 곳이 있으면 [도움]을 눌러 말씀해 주세요.</span>
          </span>
        </div>
      )}
      {project.steps7 ? (
        // 견본 v09: few words — the rule is in the bar, the buttons are under each picture
        <ExtraBar rule={`무료 고치기 ${freeLeft}번 남음 (${fx?.free ?? 0}번 중) · 그 뒤 ${dollars(PICTURE_FIX_CENTS)}`} cents={project.extraCents} accountId={project.accountId} />
      ) : (
        <>
      <p className="k-mute" style={{ margin: 0 }}>
        하나씩 보시고, 고칠 곳이 있으면 그 그림을 눌러 주세요. 다 괜찮으면 맨 아래 버튼을 눌러 주세요.
      </p>
      <p className="k-mute k-small" style={{ margin: 0 }}>
        {talking
          ? "배경에 고객님 사진을 쓰고 싶은 장면은 그 그림 아래 [📷 내 사진으로 바꾸기]를 눌러 사진을 골라 주세요. 그 장면은 AI 그림 대신 고객님 사진으로 나와요."
          : "넣고 싶은 옛 사진이 있으면, 그 장면 그림 아래 [📷 내 사진으로 바꾸기]를 눌러 주세요. 그 장면은 그림 대신 고객님 사진으로 나와요."}
      </p>
        </>
      )}
      {until && (
        <p className="k-note">
          <b style={{ display: "inline", fontSize: "inherit" }}>{when(until)}</b>까지 말씀이 없으시면 이 그림들로 영상을 만들어요.
        </p>
      )}
      {fixing.length > 0 && (
        <p className="k-note">
          ✏️ 그림을 고치고 있어요. 다 되면 이 화면에 바로 보여 드려요.{fixFull ? ` 한 번에 ${MAX_FIXING}개 장면까지 고쳐요. 하나가 끝나면 더 고칠 수 있어요.` : ""}
        </p>
      )}
      <div className="k-pics">
        {p.rows.map((r, i) => {
          if (!inPart.has(i)) return null;
          const s = r.scene;
          const v = r.latestVisual;
          const busy = fixingScene(s.id);
          // ② Tim 2026-12-05 / ① DEC-042 D3: the customer's own photo instead of the AI picture
          const mine = v?.source === "customer";
          const canPhoto = (s.choice === "ai_image" || s.choice === "ai_video") && !busy;
          const hasAi = s.assets.some((a) => a.kind === "visual" && a.source === "ai" && a.status !== "rejected");
          const pic =
            s.choice === "title_card" || !v ? (
              <div className="k-pic-card">{saying(s) || s.visual}</div>
            ) : (
              v.mime.startsWith("video/") ? (
                // Tim 2026-12-07: a Pixabay background clip plays silently in place of the picture
                <video src={url(v.id)} autoPlay muted loop playsInline preload={i > 3 ? "metadata" : "auto"} aria-label={`장면 ${i + 1} 배경`} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url(v.id)} alt={`장면 ${i + 1} 그림`} loading={i > 3 ? "lazy" : undefined} />
              )
            );
          const tags = (
            <span className="k-pic-tags">
              {s.choice === "ai_video" && !mine && <span>🎬 조금 움직여요</span>}
              {s.choice === "title_card" && <span>🔤 글자 화면</span>}
              {mine && <span className="on">📷 내 사진</span>}
              {v?.parentAssetId && !busy && <span className="on">✓ 고쳤어요</span>}
              {busy && <span className="on">✏️ 고치는 중…</span>}
            </span>
          );
          const body = (
            <>
              <div className="k-pic-img">{pic}</div>
              <div className="k-pic-say">
                <b>장면 {i + 1}</b> {tags}
                {saying(s) && s.choice !== "title_card" && <p>{saying(s)}</p>}
              </div>
            </>
          );
          const canFix = r.visual === "review" && !busy && !mine && !fixFull;
          if (project.steps7) {
            const full = r.redos >= MAX_PICTURE_FIXES;
            return (
              <div key={s.id} className="k-pic">
                <div className="k-pic-img">{pic}</div>
                {/* Tim 2026-12-07: the words heard over this picture, so the customer knows where it comes */}
                {s.choice !== "title_card" && saying(s) && <p className="k-pic-line">{saying(s)}</p>}
                <div className="k-pic-row">
                  <b>{i + 1}</b>
                  {busy ? <span className="k-chip">고치는 중…</span> : mine ? <span className="k-chip">내 사진</span> : null}
                  {/* Tim 2026-12-07: the price is in the button itself — "고치기 · $0.50" (or "· 무료") */}
                  {canFix && !full && (
                    <Link href={`${list}?scene=${i + 1}`} className="k-btn k-white">
                      고치기 · {freeLeft ? "무료" : dollars(PICTURE_FIX_CENTS)}
                    </Link>
                  )}
                  {canPhoto && <BackgroundPhoto token={token} sceneId={s.id} mine={mine} canUndo={hasAi} short />}
                </div>
              </div>
            );
          }
          return (
            <div key={s.id} className="k-pic">
              {canFix ? (
                <Link href={`${list}?scene=${i + 1}`} className="k-pic-link" aria-label={`장면 ${i + 1} 그림 보고 고치기`}>
                  {body}
                </Link>
              ) : (
                body
              )}
              {canPhoto && <BackgroundPhoto token={token} sceneId={s.id} mine={mine} canUndo={hasAi} />}
            </div>
          );
        })}
      </div>
      {/* Tim 2026-12-07: the page buttons go under the scenes, and look like buttons with words, not bare numbers */}
      {parts.length > 1 && (
        <nav className="k-parts" aria-label="장면 나눠 보기">
          <p className="k-mute k-small">
            모두 {p.rows.length}장면이에요. {PART_SCENES}장면씩 나눠 보여 드려요.
          </p>
          <div className="k-parts-row">
            {parts.map((x, k) => {
              const range = x.length > 1 ? `${x[0] + 1}~${x[x.length - 1] + 1}장면` : `${x[0] + 1}번 장면`; // one scene: "11번 장면", not "11장면"
              const ok = okParts.includes(k + 1);
              return k + 1 === part ? (
                <span key={k} className="k-btn k-white on" aria-current="page">
                  {range} · 보는 중
                </span>
              ) : (
                <Link key={k} href={`${list}?part=${k + 1}`} className={`k-btn k-white${ok ? " ok" : ""}`}>
                  {ok ? `✓ ${range} · 확인함` : `${range} 보기`}
                </Link>
              );
            })}
          </div>
        </nav>
      )}
      {!project.steps7 && <p className="k-mute k-small" style={{ marginTop: 12 }}>
        그림 {p.rows.filter((r) => r.scene.choice !== "title_card").length}장{moving ? ` · 그중 ${moving}장은 영상에서 조금 움직여요` : ""}. 그림마다 {MAX_AI_REDOS}번까지 고칠 수 있어요.
      </p>}
    </>,
    fixing.length > 0 ? (
      <button type="button" className="k-btn k-primary" disabled>
        그림을 고치고 있어요…
      </button>
    ) : parts.length > 1 && part < parts.length ? (
      // a long story: this part is approved, then the next one
      <form action={okPicturesPart.bind(null, token, part)}>
        <Submit>
          {parts[part - 1][0] + 1}~{parts[part - 1][parts[part - 1].length - 1] + 1}장면 좋아요 · 다음 장면 보기
        </Submit>
      </form>
    ) : parts.length > 1 && !allBefore ? (
      <Link href={`${list}?part=${firstOpen}`} className="k-btn k-primary">
        앞 장면부터 봐 주세요
      </Link>
    ) : (
      <ConfirmButton
        label={project.steps7 ? "모두 좋아요" : "이 그림들로 영상 만들어 주세요"}
        title="이 그림들로 만들까요?"
        body={`${talking ? `이제 말하는 모습에 ${voiceWord}를 맞추고 자막을 넣어 영상을 만들어요.` : `이제 움직임과 ${customerVoice(project.narrationVoice) ? "고객님" : "성우"} 목소리를 넣어 영상을 만들어요.`} 영상이 나오면 한 번 더 보시고 고칠 곳을 말씀하실 수 있어요.`} /* B8 (Tim 2026-12-13): the video check can fix pictures too */
        yes="네, 만들어 주세요"
        action={okPictures.bind(null, token)}
      />
    ),
  );
}

/**
 * Tim 2026-12-04: the end. The text brings the customer here.
 * DEC-042 D1 (Tim 2026-12-05): the service makes YouTube content, so the page leads to the
 * customer's own YouTube: save the video → open YouTube → paste the title and description →
 * "일부 공개" → paste the link back here. With the link, [가족에게 보내기] shares it.
 * "다르게 나왔어요" for 3 days; the video file can be saved here for 30 days.
 */
export async function DeliveredStage({ token, found, who, exit }: { token: string; found: Found; who: string; exit: string }) {
  const { project } = found;
  const pack = await db.youtubePack.findUnique({ where: { projectId: project.id } });
  const titles = (pack?.titles as string[] | null) ?? [];
  const thumbs = (pack?.thumbs as string[] | null) ?? [];
  const t = encodeURIComponent(token);
  const sent = project.deliveredAt ?? new Date();
  const keepUntil = new Date(sent.getTime() + KEEP_FILES_DAYS * DAY);
  const differentUntil = new Date(sent.getTime() + DIFFERENT_DAYS * DAY);
  // DEC-042 D5: the pictures were used by the clock and never opened → up to 3 scenes are fixed free
  const unseen = await picturesUnseen(project.id);
  const date = (d: Date) => d.toLocaleDateString("ko-KR", { timeZone: "America/New_York", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}), month: "long", day: "numeric" });
  const posted = project.youtubeUrl;
  const title = pack?.title || titles[0] || project.topic || "제 이야기";
  const save = `/api/file/video/${project.id}?t=${t}&dl=1`;

  const titleRows = titles.map((x) => (
    <div key={x} className="k-copy-row">
      <span>{x}</span>
      <CopyButton text={x} />
    </div>
  ));
  const description = pack && (
    <>
      <div className="k-text" style={{ whiteSpace: "pre-wrap", maxHeight: 220, overflow: "auto" }}>{pack.description}</div>
      <div style={{ marginTop: 8 }}>
        <CopyButton text={pack.description} label="설명 복사" />
      </div>
    </>
  );
  const thumbList = thumbs.length > 0 && (
    <details className="k-fold">
      <summary>썸네일 그림 (YouTube 첫 화면 그림 · 하지 않아도 돼요)</summary>
      <p className="k-mute k-small" style={{ margin: "0 0 8px" }}>
        YouTube 앱에서 영상을 올린 뒤 [수정] → 썸네일에서 바꿀 수 있어요. 계정에 따라 전화번호 확인이 필요할 수 있어요.
      </p>
      <div className="k-stack">
        {thumbs.map((_, n) => (
          <div key={n}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/file/thumb/${project.id}-${n}?t=${t}`} alt={`썸네일 ${n + 1}`} style={{ width: "100%", borderRadius: 12, display: "block" }} />
            <a className="k-btn k-white" href={`/api/file/thumb/${project.id}-${n}?t=${t}&dl=1`} download style={{ marginTop: 6 }}>
              <Icon name="download" /> 썸네일 {n + 1} 저장하기
            </a>
          </div>
        ))}
      </div>
    </details>
  );

  // UI 새 옷 (Tim 2026-12-05 "A 옷 + B 뼈대"): one celebration line, the video big, one main button
  // (save the video, or — once on YouTube — send it to the family), each YouTube step a title and one line.
  const poster = thumbs.length > 0 ? `/api/file/thumb/${project.id}-0?t=${t}` : undefined;
  return (
    <Shell who={who} step={3} back={exit} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      <div className="k-done-top">
        <div className="k-big" aria-hidden>
          🎉
        </div>
        <h1>영상이 완성됐어요</h1>
        <p className="k-lead">{posted ? "이제 가족에게 보내세요." : "YouTube에 올리고 가족에게 보내세요."}</p>
      </div>
      <video className="k-video-big" src={`/api/file/video/${project.id}?t=${t}`} poster={poster} controls playsInline preload="metadata" />

      {posted ? (
        <>
          <div className="k-stack" style={{ marginTop: 16 }}>
            <ShareButton url={posted} words={`[SayAndKeep] ‘${title}’ — 제 이야기를 영상으로 남겼어요. 눌러서 보세요.`} />
            <a className="k-btn k-white" href={posted} target="_blank" rel="noopener noreferrer">
              <Icon name="play" /> YouTube에서 보기
            </a>
          </div>
          <p className="k-mute" style={{ textAlign: "center", margin: "8px 0 0" }}>
            카카오톡이나 문자로 보내져요.
          </p>
          <ConfirmButton
            label="YouTube 주소 바꾸기"
            className="k-tlink"
            title="YouTube 주소를 바꿀까요?"
            body="올리는 법 화면으로 돌아가 새 주소를 넣어요."
            yes="네, 바꿀게요"
            action={clearYoutubeLink.bind(null, token)}
          />
          {pack && (
            <details className="k-fold" style={{ marginTop: 14 }}>
              <summary>YouTube 제목·설명 다시 보기</summary>
              <div className="k-stack">{titleRows}</div>
              {description}
            </details>
          )}
          {thumbList}
        </>
      ) : (
        <>
          <h2 className="k-h2">YouTube에 올리기</h2>
          <ol className="k-yt-steps">
            <li>
              <b>영상을 휴대폰에 저장해요</b>
              <a className="k-btn k-primary" href={save} download>
                <Icon name="download" /> 영상 저장하기
              </a>
            </li>
            <li>
              <b>YouTube 앱을 열어요</b>
              <span>
                <b>[＋]</b> → <b>[동영상]</b> → 저장한 영상
              </span>
            </li>
            {titles.length > 0 && (
              <li>
                <b>제목을 붙여 넣어요</b>
                <span>[복사] → 제목 칸을 길게 눌러 [붙여넣기]</span>
                <div className="k-stack">{titleRows}</div>
              </li>
            )}
            {pack && (
              <li>
                <b>설명을 붙여 넣어요</b>
                <span>[설명 복사] → 설명 칸에 [붙여넣기]</span>
                {description}
              </li>
            )}
            <li>
              <b>‘일부 공개’로 올려요</b>
              <span>링크를 받은 사람만 볼 수 있어요.</span>
            </li>
            <li>
              <b>링크를 여기에 붙여 넣어요</b>
              <span>
                <b>[공유]</b> → <b>[링크 복사]</b> → 아래 칸에 [붙여넣기]
              </span>
              <YoutubeLinkForm action={saveYoutubeLink.bind(null, token)} />
            </li>
          </ol>
          {thumbList}
          <p className="k-note">
            어려우시면 위의 <b style={{ display: "inline" }}>[도움]</b>을 눌러 주세요. 함께 올려 드려요.
          </p>
        </>
      )}

      {stillBefore(differentUntil) && (
        <div className="k-pickd" style={{ marginTop: 22, borderTop: "1px solid #ebe3d4" }}>
          <span className="k-opt-ic">
            <Icon name="redo" />
          </span>
          <span className="k-opt-t">
            <b>{unseen ? "고치고 싶은 장면이 있나요?" : "다르게 나온 곳이 있나요?"}</b>
            <span>
              {unseen ? `${date(differentUntil)}까지 ${UNSEEN_FREE_SCENES}장면 무료로 고쳐 드려요` : `${date(differentUntil)}까지 말씀하시면 고쳐 드려요`}
            </span>
          </span>
        </div>
      )}
      {stillBefore(differentUntil) && (
        <>
          <details className="k-fold">
            <summary>무엇을 고쳐 드리나요?</summary>
            {unseen
              ? `장면 그림을 미리 못 보시고 영상이 만들어졌어요. 그래서 마음에 안 드는 장면 ${UNSEEN_FREE_SCENES}개까지는 ${date(differentUntil)}까지 말씀해 주시면 무료로 고쳐 드려요.`
              : `확인하신 그림·이야기와 다른 곳(다른 그림이 들어감, 글과 다르게 읽음, 이름을 잘못 읽음, 자막 틀림, 움직이는 장면에서 얼굴이 이상함)은 ${date(differentUntil)}까지 말씀해 주시면 고쳐 드려요.`}
          </details>
          <WordsSheet
            token={token}
            pid={project.id}
            label={unseen ? "고칠 장면이 있어요" : "다르게 나온 곳이 있어요"}
            title={unseen ? "어느 장면을 어떻게 고칠까요?" : "어디가 어떻게 다른가요?"}
            hint={unseen ? "예: 장면 5 그림에서 집을 기와집으로 바꿔 주세요" : "예: 장면 5에서 제 이름을 잘못 읽어요"}
            act={reportDifferent.bind(null, token)}
          />
        </>
      )}
      {posted && (
        <a className="k-btn k-white" href={save} download style={{ marginTop: 18 }}>
          <Icon name="download" /> 영상 파일 저장하기
        </a>
      )}
      <p className="k-mute" style={{ textAlign: "center", margin: "10px 0 0" }}>
        영상 파일은 {date(keepUntil)}까지 저장하실 수 있어요.
      </p>
      <Link className="k-btn k-white" href="/my" style={{ marginTop: 12 }}>
        내 영상으로
      </Link>
    </Shell>
  );
}
