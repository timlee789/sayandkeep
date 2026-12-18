import { isPilotFree } from "@/lib/customer";
import Link from "next/link";
import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell } from "@/components/v9/Shell";
import { SheetButton, Submit } from "@/components/v9/Client";
import { LOOKS, isLook } from "@/lib/look";
import { approvedDraftOnce, readSeconds, showMinutes } from "@/lib/story";
import { dollars } from "@/lib/customer";
import { asKind, minutes, priceOf } from "@/lib/price";
import { backToPhoto, lockLook, pickReader, pickVoice } from "../v9actions";
import { VoicePickRow } from "./VoicePick";
import { SelfReadRow } from "./SelfRead";
import { scriptParts } from "@/lib/scriptRead";
import { ownVoicePossible, readerOf, readerOptions, readingSize, type Reader } from "@/lib/reader";
import { VOICES, voiceFile, voiceOf } from "@/lib/voices";
import { FIX_RULE } from "@/lib/extras";
import { DIFFERENT_DAYS, PICTURE_HOURS } from "@/lib/texts";
import { CheckThenGo } from "./Parts";
import { Prepare7 } from "./Prepare7";
import { oneStep } from "@/lib/oneStep";
import { openStoryPayment } from "@/lib/customer";
import { redirect } from "next/navigation";
import { Icon, type IconName } from "@/components/v9/Icons";
import { serviceTag } from "@/lib/services";
import { PlayButton } from "@/components/v9/Senior";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;
type Frame = (children: React.ReactNode, foot?: React.ReactNode) => React.ReactNode;

// A7 최종 확인 · 잠금. UI 새 옷 (Tim 2026-12-05 "A 옷 + B 뼈대"): two screens, one thing each —
//   1) 누가 읽어 드릴까요? — the first time here, or ?reader=1 from [바꾸기]; a tap saves it (pickReader) and goes on;
//   2) 이대로 만들까요? — the choices as picture rows, three plain lines, the rest behind [자세히], the consent.
// No new status: narrationVoice is empty until the first pick (lib/look.ts fills it at the lock for older stories).
export async function LookConfirm({ token, found, who, exit, sp, frame }: { token: string; found: Found; who: string; exit: string; sp?: Record<string, string | string[] | undefined>; frame: Frame }) {
  const { project } = found;
  const talking = project.videoKind === "talking";
  const [draft, photo] = await Promise.all([
    approvedDraftOnce(project.id),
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
  const options = readerOptions(project, possible);
  const choose = project.steps7 ? options.length > 0 : options.length > 1;
  const map = { token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making };

  // 1) 누가 읽어 드릴까요?
  if (choose && (!project.narrationVoice || sp?.reader === "1")) {
    const again = Boolean(project.narrationVoice);
    // Tim 2026-12-06: [내 목소리] opens the decided script in a popup to read it now (7-step stories)
    const parts = project.steps7 ? (await scriptParts(project.id)).map((p) => ({ no: p.no, text: p.text, sec: p.sec, readId: p.read?.id ?? null })) : [];
    return (
      <Shell who={who} service={serviceTag(found.project)} step={2} back={again ? `/p/${encodeURIComponent(token)}` : project.steps7 ? exit : backToPhoto.bind(null, token)} map={{ ...map, at7: 2 }}>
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
      <Shell who={who} service={serviceTag(found.project)} step={2} back={choose && !oneStep(project) ? `/p/${encodeURIComponent(token)}?reader=1` : exit} map={map}>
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
          pilot={await isPilotFree(project.accountId)}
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
                <PlayButton src={voiceFile(v)} label={`${v.name} 목소리 듣기`} />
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
          {FIX_RULE}
        </li>
      </ul>
      <details className="k-fold">
        <summary>자세히</summary>
        {reader === "self_read"
          ? `글을 장면으로 나누면 문자로 알려 드려요. 그때 ${talking ? "대본" : "장면 글"}을 30초씩 ${size.blocks}번 읽어 녹음해 주세요. 들어 보시고 마음에 드실 때 넘어가요. `
          : reader === "self_original"
            ? "처음 녹음을 장면마다 잘라 써요. 녹음에서 또렷하게 찾지 못한 부분이 있으면 그 부분만 읽어 달라고 문자로 부탁드려요. 말씀하신 그대로라 ‘음’, 쉬는 소리가 조금 들어갈 수 있어요. "
            : "이 뒤로는 저희가 만들어요. "}
        {talking ? "배경 그림과 말하는 모습" : "장면 그림"}을 먼저 문자로 보여 드려요. {FIX_RULE}이고, {PICTURE_HOURS}시간 안에 말씀이 없으시면 그대로 영상을 만들어요.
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
