import type { ReactNode } from "react";
import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell, Waiting, type Back } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import { AutoRefresh } from "@/components/v9/Recorder";
import { ClipUpload, TzInput } from "@/components/v9/ClipUpload";
import { gpMode } from "@/lib/googlePhotos";
import { ChapterRecorder, ChapterText } from "@/components/v9/ClipVoice";
import { EDIT_RULES } from "@/lib/clips/rules";
import { VOICES, voiceFile } from "@/lib/voices";
import { CLIPS_FREE_MIN, CLIPS_MAX_SEC, clipsBaseCents, clipsPrice } from "@/lib/price";
import { clipsTarget } from "@/lib/clips/hearts";
import { dollars } from "@/lib/customer";
import {
  CLIP_KEEP_DAYS,
  CLIP_MAX_FILES,
  CLIP_MAX_VIDEO_SEC,
  EDIT_FIX_CENTS,
  EDIT_HOURS,
  FREE_EDIT_FIXES,
  MOODS,
  WHO,
  asAsk,
  chapterSec,
  planSec,
  step7OfClips,
  voiceRoomSec,
  type Plan,
} from "@/lib/clips/common";
import {
  backToUpload,
  editLength,
  editMove,
  editOk,
  editRemake,
  editRemove,
  editRequest,
  editTimeOrder,
  editUndoRemove,
  finalComment,
  finalOk,
  readingDone,
  removeClip,
  saveAsk,
  uploadsDone,
  voiceBackToPick,
  voiceBackToTexts,
  voiceChoose,
  voiceStart,
  voiceSaveTexts,
} from "../clipsActions";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;

const minSec = (s: number) => {
  const r = Math.round(s);
  return r < 60 ? `${r}초` : `${Math.floor(r / 60)}분${r % 60 ? ` ${r % 60}초` : ""}`;
};
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const minutes = (s: number) => (s < 60 ? `${Math.round(s)}초` : `${Math.round(s / 60)}분`);
const mb = (b: bigint | number) => {
  const n = Number(b);
  return n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)}GB` : `${Math.max(1, Math.round(n / 1024 ** 2))}MB`;
};
// the customer's own clock (from 몇 가지 물음); the server runs in UTC on Vercel
const day = (d: Date, tz = "America/New_York") => d.toLocaleDateString("ko-KR", { timeZone: tz, month: "long", day: "numeric" });
const dayHour = (d: Date, tz = "America/New_York") => d.toLocaleString("ko-KR", { timeZone: tz, month: "long", day: "numeric", hour: "numeric", hourCycle: "h23" });

const WAIT: Record<string, [string, string, string]> = {
  clips_looking: ["🎞", "올리신 영상을 보고 있어요", "영상 길이에 따라 10~30분쯤 걸려요. 편집본이 되면 문자로 알려 드릴게요."],
  edit_making: ["🎬", "편집본을 만들고 있어요", "몇 분이면 돼요. 다 되면 이 화면에 바로 나와요."],
  voice_typecast: ["🎙", "성우 목소리를 준비하고 있어요", "다 되면 영상을 완성해서 알려 드릴게요."],
  final_making: ["🎬", "영상을 완성하고 있어요", "10~20분쯤 걸려요. 다 되면 문자로 알려 드릴게요."],
  clips_failed: ["🙏", "담당자가 확인하고 있어요", "조금 늦어지고 있어요. 다 되면 알려 드릴게요."],
  clips_comment: ["🙏", "담당자가 말씀하신 것을 보고 있어요", "고쳐서 다시 보여 드릴게요."],
};
const AUTO = new Set(["clips_looking", "edit_making", "voice_typecast", "final_making"]);

/** DEC-050 ③ 영상 편집 — every customer screen of a clips story. */
export async function V9Clips({ token, found }: { token: string; found: Found }) {
  const { project, participant } = found;
  const status = project.status;
  const who = `${participant.name && participant.name !== "고객" ? `${participant.name}님의` : "나의"} 영상`;
  const exit = project.accountId ? "/my" : "/";
  const back: Back = status === "clips_questions" && !project.paidAt ? backToUpload.bind(null, token) : exit;
  const at7 = step7OfClips(status).at;
  const frame = (children: ReactNode) => (
    <Shell who={who} back={back} map={{ token, status, hasTopic: Boolean(project.topic), account: Boolean(project.accountId), at7 }}>
      {children}
    </Shell>
  );
  const ask = asAsk(project.clipAsk);

  // --- 2절 영상 올리기 ---
  if (status === "clips_upload") {
    const clips = await db.clip.findMany({ where: { projectId: project.id, status: { notIn: ["removed"] } }, orderBy: { createdAt: "asc" } });
    const done = clips.filter((c) => c.status !== "uploading");
    const unfinished = clips.filter((c) => c.status === "uploading").map((c) => ({ name: c.name, size: Number(c.size) }));
    const videoSec = done.reduce((n, c) => n + (c.durationSec ?? 0), 0);
    return frame(
      <>
        <h1>찍어 두신 영상과 사진을 올려 주세요</h1>
        <div className="k-note">
          <b>이렇게 만들어요</b>
          <ul className="k-small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            <li>찍은 순서대로 이어요. 순서를 바꾸고 싶으시면 다음 물음에 적어 주세요.</li>
            <li>흔들리거나 겹치는 장면은 저희가 골라서 빼요.</li>
            <li>영상은 모두 합해 {CLIP_MAX_VIDEO_SEC / 60}분, 파일은 {CLIP_MAX_FILES}개까지, 한 파일 4GB까지 받아요.</li>
            <li>올리다 멈춰도 다시 고르시면 이어서 올라가요.</li>
          </ul>
        </div>
        <ClipUpload token={token} unfinished={unfinished} finish={uploadsDone.bind(null, token)} keepDays={CLIP_KEEP_DAYS} google={gpMode()} />
        {done.length > 0 && (
          <>
            <p className="k-label">
              올린 것 {done.length}개{videoSec ? ` · 영상 ${minutes(videoSec)}` : ""}
            </p>
            <ul className="k-cliplist">
              {done.map((c) => (
                <li key={c.id}>
                  <span className="k-cliplist-t">
                    <b>{c.name}</b>
                    <small>
                      {c.kind === "video" ? `영상${c.durationSec ? ` ${mmss(c.durationSec)}` : ""}` : "사진"} · {mb(c.size)}
                    </small>
                  </span>
                  <form action={removeClip.bind(null, token, c.id)}>
                    <button className="k-tlink">빼기</button>
                  </form>
                </li>
              ))}
            </ul>
            <form action={uploadsDone.bind(null, token)} style={{ marginTop: 18 }}>
              <label className="k-checkrow">
                <input type="checkbox" name="consent" required />
                <span>
                  올린 영상과 사진은 이 영상을 만드는 데만 써요. 영상을 받으신 뒤 {CLIP_KEEP_DAYS}일이 지나면 원본은 지워요(7일 전에 문자로 알려 드려요). 이렇게 하는 데 동의해요.
                </span>
              </label>
              <Submit>다 올렸어요</Submit>
            </form>
          </>
        )}
      </>,
    );
  }

  // --- 3절 몇 가지 물음 ---
  if (status === "clips_questions") {
    const files = await db.clip.findMany({ where: { projectId: project.id, status: "uploaded" }, select: { kind: true, durationSec: true, size: true, pick: true } });
    const videos = files.filter((c) => c.kind === "video");
    const photos = files.length - videos.length;
    // a browser that could not read a video's length: about 8 MB a second for phone 4K (the worker measures it later)
    const known = videos.every((c) => c.durationSec);
    const videoSec = videos.reduce((n, c) => n + (c.durationSec ?? Number(c.size) / 8e6), 0);
    // DEC-054: no length to pick — the price follows the finished length; the customer's parts past 20 minutes are not taken
    const t = clipsTarget(files, CLIPS_MAX_SEC);
    const a = ask;
    return frame(
      <form action={saveAsk.bind(null, token)}>
        <h1>몇 가지만 여쭤 볼게요</h1>
        <p className="k-mute">
          {[videos.length ? `영상 ${videos.length}개${known ? `(${minutes(videoSec)})` : ""}` : "", photos ? `사진 ${photos}장` : ""].filter(Boolean).join(" · ")}, 잘 받았어요.
        </p>

        <p className="k-label">1. 어디를 다녀오셨어요? (무슨 날이었어요?)</p>
        <input className="k-input k-input-left" name="where" defaultValue={a?.where ?? ""} placeholder="예: 플로리다 가족 여행" required maxLength={120} />

        <p className="k-label">2. 누구와 함께였어요?</p>
        <div className="k-chips">
          {WHO.map((w) => (
            <label key={w} className="k-chip">
              <input type="radio" name="who" value={w} defaultChecked={(a?.who ?? "가족") === w} /> {w}
            </label>
          ))}
        </div>
        <input className="k-input k-input-left" name="whoNote" defaultValue={a?.whoNote ?? ""} placeholder="(적어도 되고 안 적어도 돼요) 예: 아내, 두 딸" maxLength={120} />

        <p className="k-label">3. 값</p>
        <p className="k-mute k-small" style={{ margin: 0 }}>
          {CLIPS_FREE_MIN}분까지 {dollars(clipsBaseCents())}, 1분 늘 때마다 {dollars(clipsPrice(240).cents - clipsBaseCents())}. 길이는 편집본에서 정해져요.
        </p>
        {(() => {
          // Tim 2026-12-10: the length it will likely be (not the least price length) — one sentence
          const thin = videoSec < EDIT_RULES.thinUploadSec;
          const ai = thin ? (videos.length ? 60 : Math.min(t.base, 60)) : EDIT_RULES.fillShare * t.base;
          const est = Math.min(CLIPS_MAX_SEC, t.picked + ai);
          if (!est || t.over) return null;
          const say = thin && !t.picked ? "1~2분쯤" : est < 60 ? "1분 안쪽" : `${Math.round(est / 60)}분쯤`;
          return (
            <p className="k-note">
              올리신 것으로 보면 {say} 될 거예요.{" "}
              {clipsPrice(est).cents <= clipsBaseCents() ? `${CLIPS_FREE_MIN}분까지는 ${dollars(clipsBaseCents())}예요.` : `그러면 ${dollars(clipsPrice(est).cents)}예요.`}
              {thin && " 더 올리시려면 [‹ 이전]을 눌러 주세요."}
            </p>
          );
        })()}
        {t.picked > 0 && (
          <p className="k-note" style={t.over ? { color: "#b42318", borderColor: "#f3b3ac" } : undefined}>
            고르신 곳이 {t.marked === files.length ? "" : `${t.marked}개 파일에 `}모두 {t.picked < 60 ? `${Math.round(t.picked)}초예요` : `약 ${minutes(Math.round(t.picked / 30) * 30)}이에요`}.{" "}
            {t.over ? `${minutes(CLIPS_MAX_SEC)}까지 만들 수 있어요. [‹ 이전]에서 고른 곳을 줄여 주세요.` : "고르신 곳은 모두 넣어요."}
          </p>
        )}

        <p className="k-label">4. 어떤 느낌으로 할까요? (배경 음악)</p>
        <div className="k-chips">
          {MOODS.map((m) => (
            <label key={m.k} className="k-chip">
              <input type="radio" name="mood" value={m.k} defaultChecked={(a?.mood ?? "calm") === m.k} /> {m.name}
            </label>
          ))}
        </div>

        <p className="k-label">5. 꼭 넣고 싶은 장면이 있으세요?</p>
        <textarea className="k-input" name="must" defaultValue={a?.must ?? ""} rows={2} placeholder="예: 바다에서 아이들이 뛰는 장면" maxLength={300} />

        <p className="k-label">6. 빼 주었으면 하는 것이 있으세요?</p>
        <textarea className="k-input" name="avoid" defaultValue={a?.avoid ?? ""} rows={2} placeholder="예: 식당 안에서 찍은 것" maxLength={300} />

        <p className="k-label">7. 순서</p>
        <label className="k-checkrow">
          <input type="radio" name="order" value="time" defaultChecked={(a?.order ?? "time") === "time"} />
          <span>찍은 순서대로 (추천)</span>
        </label>
        <label className="k-checkrow">
          <input type="radio" name="order" value="customer" defaultChecked={a?.order === "customer"} />
          <span>다른 순서로 하고 싶어요</span>
        </label>
        <textarea className="k-input" name="orderNote" defaultValue={a?.orderNote ?? ""} rows={2} placeholder="다른 순서일 때만: 예: 마지막 날 불꽃놀이를 맨 처음에" maxLength={300} />

        <p className="k-label">8. 크게 나오지 않았으면 하는 분이 있으세요?</p>
        <input className="k-input k-input-left" name="faces" defaultValue={a?.faces ?? ""} placeholder="(없으면 비워 두세요) 예: 빨간 모자 쓴 남자분" maxLength={300} />

        <p className="k-label">9. 마지막 화면에 넣을 이름 (적어도 되고 안 적어도 돼요)</p>
        <input className="k-input k-input-left" name="name" defaultValue={a?.name ?? ""} placeholder="예: 김민수 가족" maxLength={60} />
        <TzInput />

        <div style={{ marginTop: 20 }}>
          <Submit disabled={t.over}>{project.paidAt ? "저장하기" : `${dollars(clipsBaseCents())} 결제하고 편집 시작하기`}</Submit>
        </div>
      </form>,
    );
  }

  // --- waiting ---
  if (WAIT[status]) {
    const [icon, title, body] = WAIT[status];
    return frame(
      <>
        {AUTO.has(status) && <AutoRefresh every={8000} />}
        <Waiting icon={icon} title={title} body={body} />
      </>,
    );
  }

  // --- 6절 편집 확인 ---
  if (status === "edit_review") {
    const rows = await db.editPlan.findMany({ where: { projectId: project.id, status: { in: ["shown", "pending"] } }, orderBy: { version: "desc" } });
    const shown = rows.find((r) => r.status === "shown");
    const pending = rows.find((r) => r.status === "pending" && (!shown || r.version > shown.version));
    if (!shown) return frame(<Waiting icon="🎬" title="편집본을 준비하고 있어요" body="잠깐이면 돼요." />);
    const plan = (pending ?? shown).json as Plan;
    const thumbs = new Set(Array.isArray(shown.thumbs) ? (shown.thumbs as { shot: string }[]).map((t) => t.shot) : []);
    const until = project.editAt ? new Date(project.editAt.getTime() + EDIT_HOURS * 3600000) : null;
    const fixes = project.editFixes;
    const free = Math.max(0, FREE_EDIT_FIXES - fixes);
    const q = `?t=${encodeURIComponent(token)}`;
    return frame(
      <>
        <h1>편집본을 보시고 알려 주세요</h1>
        <p className="k-mute">
          배경 음악만 넣은 편집본이에요 ({mmss(planSec(shown.json as Plan))}). 목소리는 영상이 완성된 뒤에 원하시면 넣을 수 있어요.
          {until && ` ${dayHour(until, ask?.tz || undefined)}까지 말씀이 없으면 이대로 다음으로 넘어가요.`}
        </p>
        {(() => {
          // DEC-054: the length now and its price, after every tap ([빼기] · [조금 길게/짧게] are in the pending copy)
          const sec = planSec(plan);
          const now = clipsPrice(sec);
          const paid = clipsPrice(project.paidSec ?? 0);
          const more = Math.max(0, now.cents - paid.cents);
          return (
            <p className="k-note k-clips-price">
              <b>
                지금 {minSec(sec)} · {dollars(Math.max(now.cents, paid.cents))}
              </b>{" "}
              {more ? `(이미 내신 ${dollars(paid.cents)} + 완성 때 ${dollars(more)})` : `(이미 내신 ${dollars(paid.cents)}에 들어 있어요)`}
              <br />
              <span className="k-small">
                {CLIPS_FREE_MIN}분까지 {dollars(clipsBaseCents())}, 1분 늘 때마다 {dollars(clipsPrice(240).cents - clipsBaseCents())} · 최대 {minutes(CLIPS_MAX_SEC)}
              </span>
            </p>
          );
        })()}
        <video className="k-video" controls playsInline preload="metadata" src={`/api/file/editdraft/${shown.id}${q}`} />

        <form action={editOk.bind(null, token)} style={{ marginTop: 14 }}>
          <Submit>이대로 좋아요</Submit>
        </form>

        {pending && (
          <div className="k-note" style={{ marginTop: 16 }}>
            <b>고친 것: {pending.why || "—"}</b>
            <p className="k-small" style={{ margin: "4px 0 10px" }}>
              다 고치셨으면 [고친 대로 다시 만들기]를 눌러 주세요. {free > 0 ? `${free}번 더 무료예요.` : `이번부터 ${dollars(EDIT_FIX_CENTS)}씩 더해져요(마지막에 한 번에).`}
            </p>
            <form action={editRemake.bind(null, token)}>
              <Submit>고친 대로 다시 만들기</Submit>
            </form>
            <form action={editUndoRemove.bind(null, token)} style={{ marginTop: 8 }}>
              <Submit className="k-btn k-white">고친 것 모두 취소</Submit>
            </form>
          </div>
        )}

        <h2 style={{ marginTop: 26 }}>장면 고르기</h2>
        <p className="k-mute k-small">빼고 싶은 장면은 [빼기]를 누르세요. 비슷한 다른 장면으로 채워요.</p>
        {plan.order === "customer" && (
          <form action={editTimeOrder.bind(null, token)}>
            <button className="k-tlink">찍은 순서로 되돌리기</button>
          </form>
        )}
        {plan.chapters.map((c, i) => (
          <section key={i} className="k-chap">
            <div className="k-chap-head">
              <b>
                {i + 1}. {c.label}
              </b>
              <small>{mmss(chapterSec(c))}</small>
            </div>
            <div className="k-shots">
              {c.shots.map((s) => (
                <div key={s.id} className="k-shot">
                  {thumbs.has(s.id) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/file/editthumb/${shown.id}~${s.id}${q}`} alt={s.why ?? "장면"} loading="lazy" />
                  ) : (
                    <span className="k-shot-new">새 장면</span>
                  )}
                  <form action={editRemove.bind(null, token, s.id)}>
                    <button className="k-shot-x" aria-label="이 장면 빼기">
                      빼기
                    </button>
                  </form>
                </div>
              ))}
            </div>
            <div className="k-chap-btns">
              <form action={editLength.bind(null, token, i, true)}>
                <button className="k-tlink" disabled={!c.spare.length}>
                  조금 길게
                </button>
              </form>
              <form action={editLength.bind(null, token, i, false)}>
                <button className="k-tlink" disabled={c.shots.length < 2}>
                  조금 짧게
                </button>
              </form>
              {i > 0 && (
                <form action={editMove.bind(null, token, i, true)}>
                  <button className="k-tlink">앞으로</button>
                </form>
              )}
              {i < plan.chapters.length - 1 && (
                <form action={editMove.bind(null, token, i, false)}>
                  <button className="k-tlink">뒤로</button>
                </form>
              )}
            </div>
          </section>
        ))}

        <h2 style={{ marginTop: 26 }}>말로 고쳐 달라고 하기</h2>
        {pending && <p className="k-mute k-small">글로 부탁하시면 위에서 고친 것은 빼고, 부탁하신 대로 다시 만들어요.</p>}
        <form action={editRequest.bind(null, token)}>
          <textarea className="k-input" name="text" rows={3} maxLength={500} placeholder="예: 둘째 날 해변 장면을 더 길게 해 주세요" required />
          <p className="k-mute k-small">
            다시 만들기는 {FREE_EDIT_FIXES}번까지 무료, 그 뒤로는 한 번에 {dollars(EDIT_FIX_CENTS)}이에요. 지금까지 {fixes}번 하셨어요.
          </p>
          <Submit className="k-btn k-white">이렇게 고쳐 주세요</Submit>
        </form>
      </>,
    );
  }

  const approved = await db.editPlan.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" } });
  const plan = approved ? (approved.json as Plan) : null;
  const q = `?t=${encodeURIComponent(token)}`;
  const starts = (p: Plan) => p.chapters.map((_, i) => p.chapters.slice(0, i).reduce((n, c) => n + chapterSec(c), 0));

  // --- 목소리 넣을까요? (DEC-052: only after the music-only video, when the customer asks) ---
  if (status === "voice_pick") {
    return frame(
      <form action={voiceChoose.bind(null, token)}>
        <h1>목소리를 넣을까요?</h1>
        <p className="k-mute">장면마다 짧게 한두 마디를 넣을 수 있어요. 넣을 말은 직접 쓰시거나 고쳐서 정하세요. 값은 같아요.</p>
        <label className="k-checkrow">
          <input type="radio" name="voice" value="none" defaultChecked />
          <span>
            <b>목소리 없이</b> — 지금처럼 배경 음악만
          </span>
        </label>
        <label className="k-checkrow">
          <input type="radio" name="voice" value="self" />
          <span>
            <b>내 목소리로</b> — {EDIT_RULES.aiVoiceDraft ? "저희가 초안을 드리면 고쳐서" : "넣을 말을 쓰시고"}, 휴대폰으로 장마다 읽어요
          </span>
        </label>
        <label className="k-checkrow">
          <input type="radio" name="voice" value="typecast" />
          <span>
            <b>성우 목소리로</b> — 아래에서 목소리를 골라 주세요
          </span>
        </label>
        <div className="k-vlist k-tclist" style={{ marginTop: 10 }}>
          {VOICES.map((v) => (
            <label key={v.key} className="k-checkrow">
              <input type="radio" name="pick" value={v.key} defaultChecked={v.key === (project.voicePick ?? "f05")} />
              <span style={{ flex: 1 }}>
                <b>{v.name}</b> <small className="k-mute">{v.says}</small>
                <audio controls preload="none" src={voiceFile(v)} />
              </span>
            </label>
          ))}
        </div>
        <div style={{ marginTop: 18 }}>
          <Submit>이렇게 할게요</Submit>
        </div>
      </form>,
    );
  }

  // --- 8절 목소리 글 ---
  if (status === "voice_script" && plan) {
    if (!plan.chapters.some((c) => c.voice)) {
      return frame(
        <>
          <AutoRefresh every={6000} />
          <Waiting icon="✂" title="장마다 넣을 글을 쓰고 있어요" body="1~2분쯤 걸려요." />
        </>,
      );
    }
    const st = starts(plan);
    return frame(
      <form action={voiceSaveTexts.bind(null, token)}>
        <h1>장마다 넣을 말을 봐 주세요</h1>
        <p className="k-mute">
          {EDIT_RULES.aiVoiceDraft ? "저희가 쓴 초안이에요. 사실과 다른 말은 꼭 고쳐 주세요." : "장마다 넣을 말을 써 주세요."} 영상을 보면서 말로 하시면 글로 바꿔 드려요. 목소리가 필요 없는
          장은 표시를 끄세요.
        </p>
        {plan.chapters.map((c, i) => (
          <section key={i} className="k-chap">
            <div className="k-chap-head">
              <b>
                {i + 1}. {c.label}
              </b>
              <small>{mmss(chapterSec(c))}</small>
            </div>
            {approved?.draftKey && <video id={`ch_${i}`} className="k-video" data-from={st[i]} playsInline controls preload="none" src={`/api/file/editdraft/${approved.id}${q}#t=${st[i]}`} />}
            <ChapterText token={token} chapter={i} initial={c.voice?.text ?? ""} on={c.voice?.on ?? true} roomSec={Math.max(3, voiceRoomSec(c))} name={c.label} videoId={`ch_${i}`} />
          </section>
        ))}
        <p className="k-label">자막</p>
        <label className="k-checkrow">
          <input type="radio" name="subtitles" value="on" defaultChecked={plan.subtitles === true} />
          <span>목소리에 자막 넣기</span>
        </label>
        <label className="k-checkrow">
          <input type="radio" name="subtitles" value="off" defaultChecked={plan.subtitles !== true} />
          <span>자막 없이</span>
        </label>
        <div style={{ marginTop: 18 }}>
          <Submit>{plan.voice === "typecast" ? "이 글로 성우에게 맡기기" : "이 글로 녹음하러 가기"}</Submit>
        </div>
        <div style={{ marginTop: 10 }}>
          <button className="k-btn k-white" formAction={voiceBackToPick.bind(null, token)} formNoValidate>
            목소리 고르기로 돌아가기
          </button>
        </div>
      </form>,
    );
  }

  // --- 8절 내 목소리 녹음 ---
  if (status === "voice_reading" && plan) {
    const reads = await db.scriptRead.findMany({ where: { projectId: project.id, status: "ok" } });
    const st = starts(plan);
    const chapters = plan.chapters.map((c, i) => ({ c, i })).filter(({ c }) => c.voice?.on);
    const done = chapters.filter(({ i }) => reads.some((r) => r.no === i + 1)).length;
    return frame(
      <>
        <h1>장마다 읽어 주세요</h1>
        <p className="k-mute">
          속도는 편하게 읽으세요. 영상은 저희가 목소리에 맞춰요. ({done}/{chapters.length})
        </p>
        {chapters.map(({ c, i }) => {
          const r = reads.find((x) => x.no === i + 1);
          return (
            <section key={i} className="k-chap">
              <div className="k-chap-head">
                <b>
                  {i + 1}. {c.label}
                </b>
                <small>{r ? "읽었어요 ✓" : "아직"}</small>
              </div>
              {approved?.draftKey && <video id={`ch_${i}`} className="k-video" data-from={st[i]} playsInline muted preload="metadata" src={`/api/file/editdraft/${approved.id}${q}#t=${st[i]}`} />}
              <p className="k-q">{c.voice?.text}</p>
              {r && <audio controls preload="none" src={`/api/file/read/${r.id}${q}`} style={{ width: "100%" }} />}
              <ChapterRecorder token={token} chapter={i} mode="read" maxSec={Math.max(20, Math.round(voiceRoomSec(c) * 2))} videoId={`ch_${i}`} />
            </section>
          );
        })}
        <form action={readingDone.bind(null, token)} style={{ marginTop: 18 }}>
          <Submit>{done >= chapters.length ? "다 읽었어요" : "다 읽으면 눌러 주세요"}</Submit>
        </form>
        <form action={voiceBackToTexts.bind(null, token)} style={{ marginTop: 10 }}>
          <Submit className="k-btn k-white">글 고치러 가기</Submit>
        </form>
      </>,
    );
  }

  // --- 10절 영상 확인 ---
  if (status === "clips_final_review") {
    const withVoice = Boolean(plan && (plan.voice === "self" || plan.voice === "typecast") && plan.chapters.some((c) => c.voice?.on));
    return frame(
      <>
        <h1>완성된 영상이에요</h1>
        <p className="k-mute">{withVoice ? "넣으신 목소리와 배경 음악이 들어간 영상이에요." : "배경 음악만 넣은 영상이에요. 원하시면 목소리를 넣을 수 있어요."}</p>
        <video className="k-video" controls playsInline preload="metadata" src={`/api/file/video/${project.id}${q}`} />
        {project.extraCents > 0 && <p className="k-mute k-small">추가 {dollars(project.extraCents)}은 받으실 때 한 번에 결제돼요.</p>}
        <form action={finalOk.bind(null, token)} style={{ marginTop: 14 }}>
          <Submit>좋아요, 받을게요</Submit>
        </form>
        <form action={voiceStart.bind(null, token)} style={{ marginTop: 10 }}>
          <Submit className="k-btn k-white">{withVoice ? "목소리 바꾸기" : "🎙 목소리 넣기"}</Submit>
        </form>
        <h2 style={{ marginTop: 24 }}>고칠 곳이 있으세요?</h2>
        <form action={finalComment.bind(null, token)}>
          <textarea className="k-input" name="text" rows={3} maxLength={600} placeholder="예: 3분쯤 나오는 글자가 틀렸어요" required />
          <Submit className="k-btn k-white">담당자에게 보내기</Submit>
        </form>
      </>,
    );
  }

  // --- 받기 ---
  if (status === "delivered" || status === "done") {
    const gone = project.deliveredAt ? new Date(project.deliveredAt.getTime() + CLIP_KEEP_DAYS * 86400000) : null;
    return frame(
      <>
        <h1>영상이 완성됐어요</h1>
        <video className="k-video" controls playsInline preload="metadata" src={`/api/file/video/${project.id}${q}`} />
        <a className="k-btn k-primary" href={`/api/file/video/${project.id}${q}&dl=1`} style={{ marginTop: 14 }}>
          영상 내려받기
        </a>
        <div className="k-note" style={{ marginTop: 16 }}>
          <b>YouTube에 올리시려면</b>
          <ol className="k-small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            <li>위 [영상 내려받기]로 휴대폰에 저장해요.</li>
            <li>YouTube 앱에서 ＋ 버튼 → 동영상 → 저장한 영상을 골라요.</li>
            <li>가족만 보시려면 공개 범위를 ‘일부 공개’로 하세요.</li>
          </ol>
        </div>
        {project.clipsGoneAt ? (
          <p className="k-mute k-small">올리신 원본은 지웠어요. 완성된 영상은 계속 받으실 수 있어요.</p>
        ) : (
          gone && <p className="k-mute k-small">올리신 원본 영상은 {day(gone, ask?.tz || undefined)}에 지워요. 완성된 영상은 계속 받으실 수 있어요.</p>
        )}
      </>,
    );
  }

  return frame(<Waiting icon="" title="준비하고 있어요" body="화면을 새로 열어 주세요." />);
}
