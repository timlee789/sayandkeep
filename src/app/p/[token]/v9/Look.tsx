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
import { customerVoice, ownVoicePossible, readerOf, readingSize, type Reader } from "@/lib/reader";
import { VOICES, voiceFile, voiceOf } from "@/lib/voices";
import { MAX_AI_REDOS } from "@/lib/collect";
import { DIFFERENT_DAYS, PICTURE_HOURS } from "@/lib/texts";
import { CheckThenGo, PhotoUpload, WordsSheet } from "./Parts";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

/**
 * Design v4 ① (DEC-034~037), after the text is confirmed:
 *   A4s 그림체 고르기 → A5 사진 한 장 (또는 말로 모습) → A7 최종 확인 · 잠금.
 * Wording: COPY-주인공닮음-기대안내 v2. After A7 the customer is asked nothing until the video.
 */
export async function LookStage({ token, found, who, exit }: { token: string; found: Found; who: string; exit: string }) {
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

  // ② A7: the last check before making — no style, no narrator; consent that the face is made to speak
  if (project.status === "look_confirm" && talking) {
    const [draft, photo] = await Promise.all([
      db.draft.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } }),
      project.lookPhotoId ? db.showing.findFirst({ where: { id: project.lookPhotoId, projectId: project.id } }) : null,
    ]);
    const text = draft?.paragraphs.map((p) => p.text) ?? [];
    const sec = readSeconds(text.join(" "));
    const possible = await ownVoicePossible(project);
    const reader = readerOf(project, possible);
    const size = readingSize(sec || project.targetSec); // the text as it will be read, not the paid length
    return frame(
      <>
        <h1>이대로 만들까요?</h1>
        <p className="k-mute" style={{ margin: 0 }}>마지막으로 한 번 보시고 아래 버튼을 눌러 주세요.</p>
        <div className="k-sum">
          <div className="k-sum-row">
            <span>
              <b>이야기 글</b>
              {draft?.title || project.topic} · 영상으로 대략 {showMinutes(sec)}
            </span>
            <SheetButton label="보기" className="k-link">
              <h3>{draft?.title || project.topic}</h3>
              <div className="k-text">
                {text.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            </SheetButton>
          </div>
          <div className="k-sum-row">
            <span>
              <b>말하는 모습</b>
              {photo ? "올려 주신 사진으로 만들어요" : "사진을 올려 주세요"}
            </span>
            {photo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/file/showing/${photo.id}?t=${encodeURIComponent(token)}`} alt="올리신 사진" />
            )}
          </div>
          <div className="k-sum-row">
            <span>
              <b>목소리</b>
              {reader === "self_original" ? "고객님 목소리 · 처음 말씀하신 녹음 그대로" : `고객님 목소리 · 장면이 정해지면 대본을 30초씩 ${size.blocks}번 읽어 녹음해 주세요`}
            </span>
          </div>
          <div className="k-sum-row">
            <span>
              <b>배경</b>
              장면마다 사진 같은 그림 · 글은 화면에 큰 자막으로
            </span>
          </div>
        </div>
        {possible && <ReaderPick token={token} reader={reader} options={["self_original", "self_read"]} size={size} talking />}
        <div className="k-note">
          <b>이렇게 해 드려요</b>
          {reader === "self_original" ? (
            <>처음 녹음을 장면마다 잘라 써요. 녹음에서 또렷하게 찾지 못한 부분이 있으면 그 부분만 읽어 달라고 문자로 부탁드려요.{" "}</>
          ) : (
            <>
              글을 장면으로 나누면 문자로 알려 드려요. 그때 <b style={{ display: "inline", fontSize: "inherit" }}>대본을 30초씩 나눠 읽어 녹음</b>해 주세요. 들어 보시고 마음에 드실 때 넘어가요.{" "}
            </>
          )}
          그다음 배경 그림과 말하는 모습을 먼저 보여 드려요. 고칠 곳은 장면마다 {MAX_AI_REDOS}번까지 고쳐 드리고, {PICTURE_HOURS}시간 안에 말씀이 없으시면 그대로 영상을 만들어요.{" "}
          완성 뒤에는 확인하신 그림·이야기와 다르게 나온 곳만 {DIFFERENT_DAYS}일 안에 고쳐 드려요.
        </div>
      </>,
      <CheckThenGo
        action={lockLook.bind(null, token)}
        box="제 사진으로 AI가 제 얼굴이 제 목소리에 맞춰 말하는 모습을 만든다는 것을 알고 동의해요. 실제와 조금 다르게 보일 수 있어요."
        label={project.paidAt ? "이대로 만들어 주세요" : "결제하고 만들기 시작"}
      />,
    );
  }

  // A7 최종 확인 · 잠금
  if (project.status === "look_confirm") {
    const [draft, photo] = await Promise.all([
      db.draft.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } }),
      project.lookPhotoId ? db.showing.findFirst({ where: { id: project.lookPhotoId, projectId: project.id } }) : null,
    ]);
    const look = isLook(project.look) ? project.look : "watercolor";
    // Tim 2026-12-04: payment comes right after this check (older stories were paid at the start)
    const price = project.paidAt ? null : await priceOf(asKind(project.videoKind), project.targetSec);
    const text = draft?.paragraphs.map((p) => p.text) ?? [];
    const sec = readSeconds(text.join(" "));
    const voice = voiceOf(project.voicePick);
    // DEC-042 D2: 누가 읽어 드릴까요? — 성우 (default) / 제 목소리 그대로 / 제가 다시 읽을게요
    const [possible, spoke] = await Promise.all([ownVoicePossible(project), db.telling.count({ where: { projectId: project.id, audioPath: { not: null } } })]);
    const reader = readerOf(project, possible);
    const size = readingSize(sec || project.targetSec); // the text as it will be read, not the paid length
    return frame(
      <>
        <h1>이대로 만들까요?</h1>
        <p className="k-mute" style={{ margin: 0 }}>
          마지막으로 한 번 보시고 아래 버튼을 눌러 주세요.{price ? " 다음 화면에서 결제하시면 만들기 시작해요." : ""}
        </p>
        <div className="k-sum">
          <div className="k-sum-row">
            <span>
              <b>이야기 글</b>
              {draft?.title || project.topic} · 읽으면 {showMinutes(sec)}쯤
            </span>
            <SheetButton label="보기" className="k-link">
              <h3>{draft?.title || project.topic}</h3>
              <div className="k-text">
                {text.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            </SheetButton>
          </div>
          <div className="k-sum-row">
            <span>
              <b>그림체</b>
              {LOOKS[look].label}
            </span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/looks/${look}-1.jpg`} alt="" style={{ width: 112, height: 63 }} />
          </div>
          <div className="k-sum-row">
            <span>
              <b>그림 속 주인공</b>
              {photo ? "올려 주신 사진을 참고해요" : `말씀하신 모습으로 그려요: ‘${(project.lookWords ?? "").slice(0, 60)}${(project.lookWords ?? "").length > 60 ? "…" : ""}’`}
            </span>
            {photo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/file/showing/${photo.id}?t=${encodeURIComponent(token)}`} alt="올리신 사진" />
            )}
          </div>
          <div className="k-sum-row">
            <span>
              <b>목소리</b>
              {reader === "self_original"
                ? "제 목소리 그대로 · 처음 말씀하신 녹음"
                : reader === "self_read"
                  ? `제가 다시 읽어요 · 30초씩 ${size.blocks}번`
                  : voice
                    ? `성우 ${voice.name} · ${voice.says}`
                    : VOICES.length
                      ? "성우 · 아래에서 골라 주세요"
                      : "성우가 읽어 드려요"}
            </span>
          </div>
          {price && (
            <div className="k-sum-row">
              <span>
                <b>가격</b>
                영상 {minutes(project.targetSec)}분까지 · {price.cents < price.list && <s className="k-mute">{dollars(price.list)}</s>} <b style={{ display: "inline" }}>{dollars(price.cents)}</b>
                {price.launch ? " (시작 기념가)" : ""}
              </span>
            </div>
          )}
        </div>
        <ReaderPick token={token} reader={reader} options={possible ? ["typecast", "self_original", "self_read"] : ["typecast", "self_read"]} size={size} />
        {!possible && spoke > 0 && project.textMode === "polished" && (
          <p className="k-mute k-small" style={{ margin: "8px 0 0" }}>
            다듬은 글은 처음 녹음과 문장이 달라 ‘제 목소리 그대로’는 쓸 수 없어요. 목소리를 남기고 싶으시면 ‘제가 다시 읽을게요’를 고르세요.
          </p>
        )}
        {reader === "typecast" && VOICES.length > 0 && (
          <>
            <p className="k-label" style={{ marginTop: 18 }}>어떤 성우로 할까요?</p>
            <p className="k-mute k-small" style={{ margin: "0 0 8px" }}>▶를 눌러 들어 보시고 마음에 드는 목소리를 골라 주세요. 고르신 목소리는 완성 영상에서 들으실 수 있어요.</p>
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
                    <form action={pickVoice.bind(null, token, v.key)}>
                      <Submit className="k-btn k-white">이 목소리로 할게요</Submit>
                    </form>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
        <div className="k-note">
          <b>이렇게 해 드려요</b>
          {reader === "self_read"
            ? `글을 장면으로 나누면 문자로 알려 드려요. 그때 대본을 30초씩 ${size.blocks}번 읽어 녹음해 주세요. 그동안 `
            : reader === "self_original"
              ? "처음 녹음을 장면마다 잘라 써요. 또렷하지 않은 부분이 있으면 그 부분만 읽어 달라고 부탁드려요. "
              : "이 뒤로는 저희가 만들어요. 먼저 "}
          <b style={{ display: "inline", fontSize: "inherit" }}>장면 그림</b>을 그려 문자로 알려 드려요. 그림을 보시고 고칠 곳은 장면마다 {MAX_AI_REDOS}번까지 고쳐 드려요.{" "}
          {PICTURE_HOURS}시간 안에 말씀이 없으시면 그대로 영상을 만들어요. 영상이 완성되면 받아 가실 링크를 문자로 보내 드려요.{" "}
          완성 뒤에는 확인하신 그림·이야기와 다르게 나온 곳만 {DIFFERENT_DAYS}일 안에 고쳐 드려요. 얼굴을 사진과 똑같이 바꿔 달라는 요청은 고치기에 들어가지 않아요.
        </div>
      </>,
      <CheckThenGo
        action={lockLook.bind(null, token)}
        box="그림 속 주인공은 저를 참고해 그린 그림이고, 실제 얼굴과 똑같지 않을 수 있다는 것을 알아요."
        label={price ? `결제하고 만들기 시작 · ${dollars(price.cents)}` : "이대로 만들어 주세요"}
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
  const phone = tail ? <>입력하신 전화번호(끝자리 <b>{tail}</b>)로</> : "입력하신 전화번호로";
  const look = LOOKS[isLook(project.look) ? project.look : "watercolor"].label;
  const pictures = !project.picturesOkAt;
  const talking = project.videoKind === "talking";
  // ② before the reading: the scenes are being made (then the customer reads them)
  const beforeReading = talking && /^scen/.test(project.status);
  const checking = project.status === "video_comment";
  const cutting = project.status === "voice_cutting"; // DEC-042 D2: the Mac worker cuts the recordings per scene
  return (
    <Shell who={who} step={3} back={exit} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      <Waiting
        icon={checking ? "🔎" : "🎨"}
        title={checking ? "말씀하신 곳을 살펴보고 있어요" : cutting ? "목소리를 장면마다 나누고 있어요" : beforeReading ? "글을 영상 장면으로 나누고 있어요" : pictures ? (talking ? "배경 그림과 말하는 모습을 만들고 있어요" : "장면 그림을 그리고 있어요") : "영상을 만들고 있어요"}
        body={
          checking
            ? "확인하신 그림·이야기와 다른 곳을 고쳐서 다시 문자로 알려 드려요."
            : cutting
              ? "녹음하신 목소리를 장면마다 맞춰 나누고 있어요. 그동안 그림도 그리고 있어요. 지금은 하실 일이 없어요."
              : beforeReading
              ? project.narrationVoice === "self_original"
                ? "장면이 정해지면 처음 녹음을 장면마다 잘라 써요. 지금은 하실 일이 없어요."
                : "장면이 정해지면 문자로 알려 드려요. 그때 대본을 30초씩 읽어 녹음해 주세요. 지금은 하실 일이 없어요."
              : pictures
              ? talking
                ? "장면마다 사진 같은 배경 그림과, 고객님 사진으로 말하는 모습을 만들고 있어요. 지금은 하실 일이 없어요."
                : `고르신 ${look}으로 장면 그림을 그리고 있어요. 지금은 하실 일이 없어요.`
              : talking
                ? "확인하신 그림에 말하는 모습과 큰 자막, 고객님 목소리를 넣어 영상으로 엮고 있어요. 더 하실 일은 없어요."
                : `확인하신 그림에 움직임과 ${customerVoice(project.narrationVoice) ? "고객님" : "성우"} 목소리를 넣어 영상으로 엮고 있어요. 더 하실 일은 없어요.`
        }
      />
      <div className="k-card k-stack" style={{ marginTop: 18 }}>
        {pictures && !checking ? (
          <>
            <span>📱 그림이 다 되면 {phone} <b>문자</b>를 보내 드려요. {PICTURE_HOURS}시간 안에 보시고 확인해 주세요.</span>
            <span>✏️ 그림을 보시고 고칠 곳은 장면마다 <b>{MAX_AI_REDOS}번</b>까지 고쳐 드려요.</span>
          </>
        ) : (
          <>
            <span>📱 영상이 완성되면 {phone} 받아 가실 링크를 <b>문자</b>로 보내 드려요.</span>
            <span>🎬 영상과 함께 YouTube에 올릴 제목·설명·썸네일도 드려요.</span>
          </>
        )}
      </div>
    </Shell>
  );
}

const READER_TEXT: Record<Reader, { icon: string; name: string; says: (size: { blocks: number; minutes: number }, talking: boolean) => string }> = {
  typecast: { icon: "🎙", name: "성우가 읽어요", says: () => "또렷하고 고른 목소리" },
  self_original: {
    icon: "🗣",
    name: "제 목소리 그대로",
    says: () => "처음 말씀하신 녹음을 그대로 써요. 가족에게 가장 반가운 목소리예요. (말씀하신 그대로라 ‘음’, 쉬는 소리가 조금 들어갈 수 있어요)",
  },
  self_read: {
    icon: "📖",
    name: "제가 다시 읽을게요",
    says: (size, talking) => `${talking ? "대본을" : "장면 글을"} 30초씩 ${size.blocks}번 읽어요. ${size.minutes}분쯤 걸려요.`,
  },
};

/** DEC-042 D2 (설계 1-2): 누가 읽어 드릴까요? — one card per choice, the chosen one marked. */
function ReaderPick({ token, reader, options, size, talking = false }: { token: string; reader: Reader; options: Reader[]; size: { blocks: number; minutes: number }; talking?: boolean }) {
  return (
    <>
      <p className="k-label" style={{ marginTop: 18 }}>
        {talking ? "처음 녹음으로 만들까요, 다시 읽으실래요?" : "누가 읽어 드릴까요?"}
      </p>
      <div className="k-stack">
        {options.map((key) => {
          const t = READER_TEXT[key];
          return (
            <div key={key} className={`k-voice${reader === key ? " on" : ""}`}>
              <div>
                <b>
                  {t.icon} {t.name}
                </b>{" "}
                <span className="k-mute k-small">{t.says(size, talking)}</span>
              </div>
              {reader === key ? (
                <span className="k-ok-tag">✓ 골랐어요</span>
              ) : (
                <form action={pickReader.bind(null, token, key)}>
                  <Submit className="k-btn k-white">이걸로 할게요</Submit>
                </form>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
