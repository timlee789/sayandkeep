import Link from "next/link";
import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell, Waiting, type Back } from "@/components/v9/Shell";
import { SheetButton, Submit } from "@/components/v9/Client";
import { AutoRefresh } from "@/components/v9/Recorder";
import { LOOK_KEYS, LOOKS, isLook } from "@/lib/look";
import { readSeconds, showMinutes } from "@/lib/story";
import { dollars } from "@/lib/customer";
import { asKind, minutes, priceOf } from "@/lib/price";
import { backToPhoto, backToStyle, lockLook, lookWords, pickLook, pickReader, pickVoice } from "../v9actions";
import { VoicePickRow } from "./VoicePick";
import { SelfReadRow } from "./SelfRead";
import { scriptParts } from "@/lib/scriptRead";
import { customerVoice, ownVoicePossible, readerOf, readingSize, type Reader } from "@/lib/reader";
import { VOICES, voiceFile, voiceOf } from "@/lib/voices";
import { MAX_AI_REDOS } from "@/lib/collect";
import { DIFFERENT_DAYS, PICTURE_HOURS } from "@/lib/texts";
import { PICTURE_HOURS_WORD } from "@/lib/hours";
import { notPictureText } from "@/lib/videoFix";
import { CheckThenGo, PhotoUpload, WordsSheet } from "./Parts";
import { Prepare7 } from "./Prepare7";
import { oneStep } from "@/lib/oneStep";
import { openStoryPayment } from "@/lib/customer";
import { redirect } from "next/navigation";
import { Icon, type IconName } from "@/components/v9/Icons";
import { screenC } from "@/lib/talking";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

/**
 * Design v4 ① (DEC-034~037), after the text is confirmed:
 *   A4s 그림체 고르기 → A5 사진 한 장 (또는 말로 모습) → A7 최종 확인 · 잠금.
 * Wording: COPY-주인공닮음-기대안내 v2. After A7 the customer is asked nothing until the video.
 */
export async function LookStage({ token, found, who, exit, sp }: { token: string; found: Found; who: string; exit: string; sp?: Record<string, string | string[] | undefined> }) {
  const { project } = found;
  const talking = project.videoKind === "talking"; // DEC-038 ② 말하는 영상: no style, the photo is required
  const back: Back =
    project.status === "look_photo" ? (talking ? exit : backToStyle.bind(null, token)) : project.status === "look_confirm" ? backToPhoto.bind(null, token) : exit;
  const frame = (children: React.ReactNode, foot?: React.ReactNode) => (
    <Shell who={who} step={2} foot={foot} back={back} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      {children}
    </Shell>
  );

  // A4s 그림체 고르기
  if (project.status === "look_style") {
    return frame(
      <>
        <h1>어떤 그림으로 만들까요?</h1>
        <p className="k-mute" style={{ margin: 0 }}>영상의 모든 장면을 고르신 그림체로 그려요. 아래는 견본 이야기예요.</p>
        {LOOK_KEYS.map((k) => (
          <form key={k} action={pickLook.bind(null, token, k)}>
            <button className={`k-look${project.look === k ? " on" : ""}`} aria-label={`${LOOKS[k].label} 고르기`}>
              <div className="k-look-grid">
                {[1, 2, 3, 4].map((n) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={n} src={`/looks/${k}-${n}.jpg`} alt="" loading={n > 2 ? "lazy" : undefined} />
                ))}
              </div>
              <div className="k-look-name">
                <span>{LOOKS[k].label}</span>
                <small>{LOOKS[k].says}</small>
              </div>
              <span className="k-btn k-primary" style={{ marginTop: 8 }}>이 그림으로 할게요</span>
            </button>
          </form>
        ))}
        <p className="k-note">
          그림체마다 얼굴을 그리는 방식이 달라요. <b style={{ display: "inline", fontSize: "inherit" }}>수채화</b>는 부드럽고 단순하게,{" "}
          <b style={{ display: "inline", fontSize: "inherit" }}>애니메이션</b>은 조금 더 자세하게 그려요.
        </p>
        <form action={pickLook.bind(null, token, "watercolor")} style={{ marginTop: 10 }}>
          <Submit className="k-link">잘 모르겠어요, 추천대로 해 주세요 (수채화)</Submit>
        </form>
      </>,
    );
  }

  // ② A5: the photo that will speak (required)
  if (project.status === "look_photo" && talking) {
    return frame(
      <>
        <h1>말하는 모습으로 만들 사진 한 장을 올려 주세요</h1>
        <p className="k-mute" style={{ margin: 0 }}>혼자 찍은 사진, 얼굴이 정면으로 잘 보이고, 가슴까지 나오면 가장 좋아요.</p>
        <div className="k-note">
          이 사진으로 고객님 얼굴이 고객님 목소리에 맞춰 <b style={{ display: "inline", fontSize: "inherit" }}>입을 움직이며 말하는 모습</b>을 AI로 만들어요. 영상 오른쪽 아래 흰 네모 안에 나와요.
          <br />
          배경은 지워서 흰색으로 바꾸고, 흑백 사진이면 컬러로 바꿔요.
        </div>
        <div style={{ marginTop: 14 }}>
          <PhotoUpload token={token} look />
        </div>
        <p className="k-mute k-small" style={{ marginTop: 12 }}>
          사진은 이 영상을 만드는 데만 쓰고, 영상을 받으신 뒤 지워요. 다른 곳에 쓰거나 보여 드리지 않아요. 선글라스나 모자로 얼굴이 가려진 사진, 여러 사람이 나온 사진은 잘 안 돼요.
        </p>
      </>,
    );
  }

  // A5 사진 한 장
  if (project.status === "look_photo") {
    return frame(
      <>
        <h1>얼굴이 잘 보이는 사진 한 장을 올려 주세요</h1>
        <p className="k-mute" style={{ margin: 0 }}>혼자 찍은 사진, 정면, 평소에 안경을 쓰시면 쓴 채로요.</p>
        <div className="k-note">
          사진을 보고 머리 모양, 얼굴형, 옷차림을 참고해 그림 속 주인공을 그려요. 얼굴이 크게 나오는 장면에서 사진을 참고해요.{" "}
          <b style={{ display: "inline", fontSize: "inherit" }}>사진처럼 똑같이 그리지는 않아요.</b>
        </div>
        <div style={{ marginTop: 14 }}>
          <PhotoUpload token={token} look />
        </div>
        <p className="k-mute k-small" style={{ marginTop: 12 }}>사진은 그림 속 주인공을 그리는 데만 쓰고, 영상을 받으신 뒤 지워요. 다른 곳에 쓰거나 보여 드리지 않아요.</p>
        <div className="k-sum" style={{ marginTop: 18 }}>
          <p style={{ margin: 0, fontWeight: 700 }}>사진이 없으신가요?</p>
          <p className="k-mute k-small" style={{ margin: "4px 0 10px" }}>
            사진이 없어도 괜찮아요. 나이, 머리 모양과 색, 안경, 자주 입는 옷을 말씀해 주세요. 말씀으로 그리면 분위기가 비슷한 정도예요.
          </p>
          <WordsSheet
            token={token}
            pid={project.id}
            label="🎤 제 모습을 말로 할게요"
            title="어떤 모습이신지 말씀해 주세요"
            hint="예: 일흔 살, 짧은 흰머리, 금테 안경, 자주 입는 옷은 회색 조끼"
            act={lookWords.bind(null, token)}
          />
        </div>
      </>,
    );
  }

  // A7 최종 확인 · 잠금. UI 새 옷 (Tim 2026-12-05 "A 옷 + B 뼈대"): two screens, one thing each —
  //   1) 누가 읽어 드릴까요? — the first time here, or ?reader=1 from [바꾸기]; a tap saves it (pickReader) and goes on;
  //   2) 이대로 만들까요? — the choices as picture rows, three plain lines, the rest behind [자세히], the consent.
  // No new status: narrationVoice is empty until the first pick (lib/look.ts fills it at the lock for older stories).
  if (project.status === "look_confirm") {
    const [draft, photo] = await Promise.all([
      db.draft.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } }),
      project.lookPhotoId ? db.showing.findFirst({ where: { id: project.lookPhotoId, projectId: project.id } }) : null,
    ]);
    const text = draft?.paragraphs.map((p) => p.text) ?? [];
    const sec = readSeconds(text.join(" "));
    // DEC-042 D2: 누가 읽어 드릴까요? — 성우 (default) / 제 목소리 그대로 / 제가 다시 읽을게요
    const [possible, spoke] = await Promise.all([ownVoicePossible(project), db.telling.count({ where: { projectId: project.id, audioPath: { not: null } } })]);
    const reader = readerOf(project, possible);
    const size = readingSize(sec || project.targetSec); // the text as it will be read, not the paid length
    // Tim 2026-12-06 (7-step): 내가 들어가는 영상 also reads in the [내 목소리] popup, so 3 대본 녹음 always has a choice to show
    // Tim 2026-12-11: 2 내가 말하는 영상 picked on the main page — the customer's own voice only, no 성우
    const ownOnly = project.service === "talk";
    const options: Reader[] = ownOnly
      ? possible
        ? ["self_original", "self_read"]
        : ["self_read"]
      : talking
      ? project.steps7
        ? possible
          ? ["typecast", "self_original", "self_read"]
          : ["typecast", "self_read"]
        : possible
          ? ["self_original", "self_read"]
          : []
      : possible
        ? ["typecast", "self_original", "self_read"]
        : ["typecast", "self_read"];
    const choose = project.steps7 ? options.length > 0 : options.length > 1;
    const map = { token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making };

    // 1) 누가 읽어 드릴까요?
    if (choose && (!project.narrationVoice || sp?.reader === "1")) {
      const again = Boolean(project.narrationVoice);
      // Tim 2026-12-06: [내 목소리] opens the decided script in a popup to read it now (7-step stories)
      const parts = project.steps7 ? (await scriptParts(project.id)).map((p) => ({ no: p.no, text: p.text, sec: p.sec, readId: p.read?.id ?? null })) : [];
      return (
        <Shell who={who} step={2} back={again ? `/p/${encodeURIComponent(token)}` : project.steps7 ? exit : backToPhoto.bind(null, token)} map={{ ...map, at7: 2 }}>
          {/* Tim 2026-12-06: no title or line above — the buttons say it */}
          <ReaderPick token={token} reader={again ? reader : null} options={options} size={size} talking={talking} popup={project.steps7} voicePick={project.voicePick} parts={parts} />
          {!talking && !possible && spoke > 0 && project.textMode === "polished" && (
            <p className="k-mute" style={{ marginTop: 16 }}>다듬은 글이라 ‘제 목소리 그대로’는 쓸 수 없어요.</p>
          )}
        </Shell>
      );
    }

    // Tim 2026-12-11 이야기 넣기 · 이야기 그림 영상: the kind was picked on the main page and nothing else is needed —
    // straight to the payment page (after it, the pictures start; 장면 확인 shows them with the words)
    if (project.steps7 && oneStep(project) && !talking && !project.paidAt && project.accountId) {
      if (!project.likenessOkAt) await db.project.update({ where: { id: project.id }, data: { likenessOkAt: new Date(), aiRefConsent: false } });
      const pay = await openStoryPayment(project.accountId, project.id);
      redirect(`/pay?id=${pay.id}`);
    }

    // 2) DEC-045 4 영상 준비 — the 7-step stories: kind · photo · reader · script · price · pay
    if (project.steps7) {
      return (
        // Tim 2026-12-06: ‹ 이전 goes back to 3 대본 녹음 (it went to 영상 리스트)
        <Shell who={who} step={2} back={choose && !oneStep(project) ? `/p/${encodeURIComponent(token)}?reader=1` : exit} map={map}>
          <Prepare7
            token={token}
            kind={talking ? "talking" : "pictures"}
            sec={sec}
            photoSrc={photo ? `/api/file/showing/${photo.id}?t=${encodeURIComponent(token)}` : null}
            reader={reader}
            narrator={reader === "typecast" ? (voiceOf(project.voicePick)?.name ?? null) : null}
            paid={Boolean(project.paidAt)}
            fixed={Boolean(project.service)}
            direct={oneStep(project)}
          />
        </Shell>
      );
    }

    // 2) 이대로 만들까요?
    const look = isLook(project.look) ? project.look : "watercolor";
    // Tim 2026-12-04: payment comes right after this check (older stories were paid at the start)
    const price = project.paidAt ? null : await priceOf(asKind(project.videoKind), project.targetSec);
    const voice = voiceOf(project.voicePick);
    const photoSrc = photo ? `/api/file/showing/${photo.id}?t=${encodeURIComponent(token)}` : null;
    const R = READER_TEXT[reader];
    const voiceName = reader === "typecast" && voice ? `성우 ${voice.name}` : R.name;
    return frame(
      <>
        <h1>이대로 만들까요?</h1>
        <div>
          {talking ? (
            <div className="k-pickd">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {photoSrc ? <img className="k-opt-img" src={photoSrc} alt="올리신 사진" /> : <span className="k-opt-ic"><Icon name="photo" /></span>}
              <span className="k-opt-t">
                <b>{photo ? "이 사진이 말해요" : "사진을 올려 주세요"}</b>
                <span>말하는 모습</span>
              </span>
            </div>
          ) : (
            <div className="k-pickd">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="k-opt-img" src={`/looks/${look}-1.jpg`} alt="" />
              <span className="k-opt-t">
                <b>{LOOKS[look].label}</b>
                <span>{photo ? "내 사진을 참고해 그려요" : "말씀하신 모습으로 그려요"}</span>
              </span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {photoSrc && <img className="k-opt-img k-opt-img-s" src={photoSrc} alt="올리신 사진" />}
            </div>
          )}
          <div className="k-pickd">
            <span className="k-opt-ic">
              <Icon name={R.icon} />
            </span>
            <span className="k-opt-t">
              <b>{voiceName}</b>
              <span>{reader === "self_read" ? `30초씩 ${size.blocks}번 읽어요` : "목소리"}</span>
            </span>
            {options.length > 1 && <Link href={`/p/${encodeURIComponent(token)}?reader=1`}>바꾸기</Link>}
          </div>
          <div className="k-pickd">
            <span className="k-opt-ic">
              <Icon name="book" />
            </span>
            <span className="k-opt-t">
              <b>{draft?.title || project.topic}</b>
              <span>이야기 · {showMinutes(sec)}쯤</span>
            </span>
            <SheetButton label="보기" className="k-tlink">
              <h3>{draft?.title || project.topic}</h3>
              <div className="k-text">
                {text.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            </SheetButton>
          </div>
          {price && (
            <div className="k-pickd">
              <span className="k-opt-ic">$</span>
              <span className="k-opt-t">
                <b>영상 {minutes(project.targetSec)}분까지</b>
                <span>
                  {dollars(price.cents)}
                  {price.cents < price.list && <> (원래 <s>{dollars(price.list)}</s>)</>}
                  {price.launch ? " · 시작 기념가" : ""}
                </span>
              </span>
            </div>
          )}
        </div>
        {reader === "typecast" && VOICES.length > 0 && (
          <>
            <p className="k-label" style={{ marginTop: 18 }}>어떤 성우로 할까요?</p>
            <div className="k-stack">
              {VOICES.map((v) => (
                <div key={v.key} className={`k-voice${project.voicePick === v.key ? " on" : ""}`}>
                  <div>
                    <b>{v.name}</b> <span className="k-mute k-small">{v.says}</span>
                  </div>
                  <audio controls preload="none" src={voiceFile(v)} aria-label={`${v.name} 목소리 듣기`} />
                  {project.voicePick === v.key ? (
                    <span className="k-ok-tag">✓ 골랐어요</span>
                  ) : (
                    <form action={pickVoice.bind(null, token, v.key, "")}>
                      <Submit className="k-btn k-white">이 목소리로 할게요</Submit>
                    </form>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
        <ul className="k-lines">
          {reader === "self_read" && (
            <li>
              <Icon name="mic" />
              장면이 정해지면 30초씩 읽어 주세요
            </li>
          )}
          {reader === "self_original" && (
            <li>
              <Icon name="scissors" />
              처음 녹음을 장면마다 잘라 써요
            </li>
          )}
          <li>
            <Icon name="brush" />
            {talking ? "배경과 말하는 모습을 먼저 보여 드려요" : "장면 그림을 먼저 보여 드려요"}
          </li>
          <li>
            <Icon name="redo" />
            장면마다 {MAX_AI_REDOS}번까지 고쳐 드려요
          </li>
        </ul>
        <details className="k-fold">
          <summary>자세히</summary>
          {reader === "self_read"
            ? `글을 장면으로 나누면 문자로 알려 드려요. 그때 ${talking ? "대본" : "장면 글"}을 30초씩 ${size.blocks}번 읽어 녹음해 주세요. 들어 보시고 마음에 드실 때 넘어가요. `
            : reader === "self_original"
              ? "처음 녹음을 장면마다 잘라 써요. 녹음에서 또렷하게 찾지 못한 부분이 있으면 그 부분만 읽어 달라고 문자로 부탁드려요. 말씀하신 그대로라 ‘음’, 쉬는 소리가 조금 들어갈 수 있어요. "
              : "이 뒤로는 저희가 만들어요. "}
          {talking ? "배경 그림과 말하는 모습" : "장면 그림"}을 먼저 문자로 보여 드려요. 고칠 곳은 장면마다 {MAX_AI_REDOS}번까지 고쳐 드리고, {PICTURE_HOURS}시간 안에 말씀이 없으시면 그대로 영상을 만들어요.
          영상이 완성되면 받아 가실 링크를 문자로 보내 드려요. 완성 뒤에는 확인하신 그림·이야기와 다르게 나온 곳만 {DIFFERENT_DAYS}일 안에 고쳐 드려요.
          {!talking && " 얼굴을 사진과 똑같이 바꿔 달라는 요청은 고치기에 들어가지 않아요."}
        </details>
      </>,
      <CheckThenGo
        action={lockLook.bind(null, token)}
        box={
          talking
            ? "제 사진으로 AI가 제 얼굴이 제 목소리에 맞춰 말하는 모습을 만든다는 것을 알고 동의해요. 실제와 조금 다르게 보일 수 있어요."
            : "그림 속 주인공은 저를 참고해 그린 그림이고, 실제 얼굴과 똑같지 않을 수 있다는 것을 알아요."
        }
        label={price ? "결제하고 만들기 시작" : "이대로 만들어 주세요"}
      />,
    );
  }
  return frame(<><AutoRefresh /><Waiting title="잠시만 기다려 주세요" /></>);
}

/** After the lock (DEC-035): we work, the customer waits — until the pictures, then until the video. */
/** Tim 2026-12-04: say that a text comes to the phone number they gave, first for the pictures, then for the video. */
export async function MakingWait({ token, found, who, exit }: { token: string; found: Found; who: string; exit: string }) {
  const { project } = found;
  const account = project.accountId ? await db.account.findUnique({ where: { id: project.accountId }, select: { phone: true } }) : null;
  const tail = account?.phone.replace(/\D/g, "").slice(-4);
  const look = LOOKS[isLook(project.look) ? project.look : "watercolor"].label;
  const pictures = !project.picturesOkAt;
  const talking = project.videoKind === "talking";
  // screen C (C4): no scene pictures — the person card is made, then the customer's photos ("사진 넣기")
  const c = screenC(project);
  // ② before the reading: the scenes are being made (then the customer reads them)
  const beforeReading = talking && /^scen/.test(project.status);
  // Tim 2026-12-06: a fix of the finished video — by Tim (video_comment) or by the AI (redraw → the video again)
  const autoFixing = Boolean(project.videoComment && project.picturesOkAt) && ["collecting_assets", "assets_ready", "video_rendering"].includes(project.status);
  const checking = project.status === "video_comment" || autoFixing;
  // Tim 2026-12-06: the part of the request that is not a picture is not fixed here — the customer e-mails it
  const lastFix = autoFixing ? await db.event.findFirst({ where: { projectId: project.id, type: "video_comment" }, orderBy: { createdAt: "desc" } }) : null;
  const notPicture = Boolean((lastFix?.detail as { other?: string | null } | null)?.other);
  const cutting = project.status === "voice_cutting"; // DEC-042 D2: the Mac worker cuts the recordings per scene
  // UI 새 옷 (Tim 2026-12-05): a line icon, a short title and one line, the chosen look as three pictures,
  // where we are as four dots, and two plain lines.
  // Tim 2026-12-06: say roughly how long the pictures take (they start without Tim's approval now). Local runs:
  // the scene split ~3 min, about 10 pictures 5~7 min once the PC is up. Not shown when Tim has to look first.
  const late = project.status === "scenario_tim_review" || project.status === "scenario_failed";
  const now = checking || !pictures ? 3 : beforeReading || /^scen/.test(project.status) ? 0 : 1;
  const track = c ? ["글 나누기", "영상 준비", "사진 넣기", "영상"] : ["글 나누기", "그림", "그림 확인", "영상"];
  const lookKey = isLook(project.look) ? project.look : "watercolor";
  return (
    <Shell who={who} step={3} back={exit} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      <Waiting
        icon={checking ? "🔎" : cutting ? "✂" : !pictures ? "🎬" : "🎨"}
        title={checking ? "말씀하신 곳을 고치고 있어요" : cutting ? "목소리를 나누고 있어요" : beforeReading ? "글을 장면으로 나누고 있어요" : pictures ? (c ? "말하는 모습을 준비하고 있어요" : talking ? "배경과 말하는 모습을 만들고 있어요" : "장면 그림을 그리고 있어요") : "영상을 만들고 있어요"}
        body={
          checking
            ? "다 되면 다시 알려 드려요."
            : cutting
              ? "장면마다 맞춰 나눠요. 그동안 그림도 그려요."
              : beforeReading
                ? project.narrationVoice === "self_original"
                  ? "처음 녹음을 장면마다 잘라 쓸 거예요."
                  : "다 되면 읽으실 대본을 보내 드려요."
                : pictures
                  ? c
                    ? "보내 주신 사진으로 말하는 모습을 만들어요. 다 되면 영상에 넣을 사진을 여쭤 볼게요."
                    : talking
                    ? "장면마다 배경과 말하는 모습을 만들어요."
                    : `고르신 ${look}으로 그려요.`
                  : talking
                    ? "말하는 모습에 자막과 목소리를 넣어요."
                    : `그림에 움직임과 ${customerVoice(project.narrationVoice) ? "고객님" : "성우"} 목소리를 넣어요.`
        }
      >
        {pictures && !talking && !checking && (
          <div className="k-scene3" aria-label={`고르신 ${look} 견본`}>
            {[1, 2, 3].map((n) => (
              <span key={n}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/looks/${lookKey}-${n}.jpg`} alt="" />
              </span>
            ))}
          </div>
        )}
        <ol className="k-track" aria-label={`지금 ${track[now]}`}>
          {track.map((t, i) => (
            <li key={t} className={i < now ? "done" : i === now ? "now" : ""}>
              <i />
              {t}
            </li>
          ))}
        </ol>
      </Waiting>
      <ul className="k-lines">
        <li>
          <Icon name="phone" />
          <span>
            다 되면 문자로 알려 드려요{tail ? <> (끝자리 <b>{tail}</b>)</> : ""}
          </span>
        </li>
        {pictures && !checking ? (
          <>
            <li>
              <Icon name="clock" />
              {late ? "조금 늦어지고 있어요. 다 되면 바로 알려 드려요" : <span>장면이 나오기까지 <b>보통 10~20분</b>쯤 걸려요</span>}
            </li>
            <li>
              <Icon name="check" />
              받으시면 {PICTURE_HOURS_WORD} 안에 봐 주세요
            </li>
            <li>
              <Icon name="redo" />
              그림은 장면마다 {MAX_AI_REDOS}번까지 고쳐 드려요
            </li>
          </>
        ) : (
          <>
            {autoFixing && (
              <li>
                <Icon name="clock" />
                <span>
                  고친 영상이 나오기까지 <b>보통 10~20분</b>쯤 걸려요
                </span>
              </li>
            )}
            {notPicture && (
              <li>
                <Icon name="pen" />
                <span>{notPictureText()}</span>
              </li>
            )}
            <li>
              <Icon name="film" />
              YouTube 제목·설명·썸네일도 드려요
            </li>
          </>
        )}
      </ul>
    </Shell>
  );
}

const READER_TEXT: Record<Reader, { icon: IconName; name: string; says: (size: { blocks: number; minutes: number }, talking: boolean) => string }> = {
  typecast: { icon: "speaker", name: "성우 목소리", says: () => "또렷하고 고른 목소리" },
  self_original: { icon: "person", name: "제 목소리 그대로", says: () => "처음 녹음 그대로 · ‘음’ 소리도 들어가요" },
  self_read: {
    icon: "mic",
    name: "내 목소리",
    says: (size, talking) => `${talking ? "대본을" : "글을"} 30초씩 ${size.blocks}번 · ${size.minutes}분쯤`,
  },
};

/** DEC-042 D2 (설계 1-2) — UI 새 옷: one row per choice (icon · name · one line); a tap saves it and goes on to the check. */
function ReaderPick({
  token,
  reader,
  options,
  size,
  talking = false,
  popup = false,
  voicePick = null,
  parts = [],
}: {
  token: string;
  reader: Reader | null;
  options: Reader[];
  size: { blocks: number; minutes: number };
  talking?: boolean;
  popup?: boolean; // Tim 2026-12-06 (7-step stories): [성우 목소리] opens the voices in a popup
  voicePick?: string | null;
  parts?: { no: number; text: string; sec: number; readId: string | null }[]; // Tim 2026-12-06: [내 목소리] reads them in a popup
}) {
  return (
    <div>
      {options.map((key) => {
        const t = READER_TEXT[key];
        const on = reader === key;
        if (key === "typecast" && popup && VOICES.length > 0)
          return (
            <VoicePickRow
              key={key}
              token={token}
              name={t.name}
              says={t.says(size, talking)}
              on={on}
              picked={voicePick}
              voices={VOICES.map((v) => ({ key: v.key, name: v.name, says: v.says, gender: v.gender, src: voiceFile(v) }))}
            />
          );
        if (key === "self_read" && popup && parts.length > 0)
          return <SelfReadRow key={key} token={token} name={t.name} says={`대본을 ${parts.length}번에 나눠 읽어요 · ${size.minutes}분쯤`} on={on} parts={parts} />;
        return (
          <form key={key} action={pickReader.bind(null, token, key, "confirm")}>
            <button className={`k-opt${on ? " on" : ""}`} aria-pressed={on}>
              <span className="k-opt-ic">
                <Icon name={t.icon} />
              </span>
              <span className="k-opt-t">
                <b>{t.name}</b>
                <span>{t.says(size, talking)}</span>
              </span>
              <span className="k-opt-end">
                <Icon name={on ? "check" : "chev"} />
              </span>
            </button>
          </form>
        );
      })}
    </div>
  );
}
