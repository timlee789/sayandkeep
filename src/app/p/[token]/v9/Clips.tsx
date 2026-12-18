import type { ReactNode } from "react";
import { db } from "@/lib/db";
import type { resolveToken } from "@/lib/access";
import { Shell, Waiting, type Back } from "@/components/v9/Shell";
import { Submit } from "@/components/v9/Client";
import { AutoRefresh } from "@/components/v9/Recorder";
import { ClipUpload, TzInput } from "@/components/v9/ClipUpload";
import { gpMode } from "@/lib/googlePhotos";
import { ChapterRecorder, ChapterText, VoiceChoice } from "@/components/v9/ClipVoice";
import { EDIT_RULES } from "@/lib/clips/rules";
import { VOICES, voiceFile } from "@/lib/voices";
import { CLIPS_FREE_MIN, CLIPS_MAX_SEC, clipsBaseCents, clipsPrice } from "@/lib/price";
import { asPick, clipsTarget, piecesOf, piecesSec } from "@/lib/clips/hearts";
import { dollars, isPilotFree } from "@/lib/customer";
import { differentUntil, editDeadline, finalDeadline } from "@/lib/clips/clock";
import { stillBefore } from "@/lib/texts";
import { voicesMissing } from "@/lib/clips/voiceWeb";
import {
  CLIP_KEEP_DAYS,
  CLIP_MAX_FILES,
  CLIP_MAX_VIDEO_SEC,
  EDIT_FIX_CENTS,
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
  clearPick,
  clipsDifferent,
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
  voiceKeep,
  voiceStart,
  voiceSaveTexts,
} from "../clipsActions";
import { PlayButton, QSteps, VideoShare } from "@/components/v9/Senior";
import { serviceTag } from "@/lib/services";
import { WordsSheet } from "./Parts";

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
  // D3 (Tim 2026-12-13): the screen changes by itself (AutoRefresh) and a text goes out for every edit, the remade too
  edit_making: ["🎬", "편집본을 만들고 있어요", "몇 분이면 돼요. 다 되면 이 화면이 저절로 바뀌고, 문자로도 알려 드려요."],
  voice_typecast: ["🎙", "성우 목소리를 준비하고 있어요", "다 되면 영상을 완성해서 알려 드릴게요."],
  final_making: ["🎬", "영상을 완성하고 있어요", "10~20분쯤 걸려요. 다 되면 문자로 알려 드릴게요."],
  clips_failed: ["🙏", "담당자가 확인하고 있어요", "조금 늦어지고 있어요. 다 되면 알려 드릴게요."],
  clips_comment: ["🙏", "담당자가 말씀하신 것을 보고 있어요", "고쳐서 다시 보여 드릴게요."],
};
const AUTO = new Set(["clips_looking", "edit_making", "voice_typecast", "final_making"]);
// Tim 2026-12-13: the screens where Tim works (a stop, the customer's words) look again now and then too
const SLOW = new Set(["clips_failed", "clips_comment"]);

/** DEC-050 ③ 영상 편집 — every customer screen of a clips story. */
export async function V9Clips({ token, found }: { token: string; found: Found }) {
  const { project, participant } = found;
  const status = project.status;
  const who = `${participant.name && participant.name !== "고객" ? `${participant.name}님의` : "나의"} 영상`;
  const exit = project.accountId ? "/my" : "/";
  // D14 (Tim 2026-12-13): 목소리 넣을까요? goes back to the finished video, nothing changed
  const back: Back = status === "clips_questions" && !project.paidAt ? backToUpload.bind(null, token) : status === "voice_pick" ? voiceKeep.bind(null, token) : exit;
  const at7 = step7OfClips(status, project).at;
  // A4 (Tim 2026-12-13): an invited pilot customer pays nothing — no money on these screens
  const pilot = await isPilotFree(project.accountId);
  const frame = (children: ReactNode) => (
    <Shell who={who} service={serviceTag(found.project)} back={back} map={{ token, status, hasTopic: Boolean(project.topic), account: Boolean(project.accountId), at7 }}>
      {children}
    </Shell>
  );
  const ask = asAsk(project.clipAsk);

  // --- 2절 영상 올리기 ---
  if (status === "clips_upload") {
    const clips = await db.clip.findMany({ where: { projectId: project.id, status: { notIn: ["removed"] } }, orderBy: { createdAt: "asc" } });
    const done = clips.filter((c) => c.status !== "uploading");
    // Tim 2026-12-13: a file that did not finish — from this phone (pick it again) or from Google 포토 (get it again) — with [빼기]
    const unfinished = clips.filter((c) => c.status === "uploading").map((c) => ({ id: c.id, name: c.name, size: Number(c.size), google: Boolean((c.upload as { gp?: unknown } | null)?.gp) }));
    const videoSec = done.reduce((n, c) => n + (c.durationSec ?? 0), 0);
    // D5 (Tim 2026-12-13): the parts picked in each file, from the server (the 고르기 screen keeps them only in this phone's memory)
    const pickedOf = (c: (typeof done)[number]) => piecesSec(piecesOf(asPick(c.pick), c.durationSec, c.kind === "photo"));
    const fromPhone = unfinished.filter((u) => !u.google);
    const fromGoogle = unfinished.filter((u) => u.google);
    return frame(
      <>
        <h1>찍어 두신 영상과 사진을 올려 주세요</h1>
        {/* 시니어 UI 2단계 (검토 편집 올리기): one plain line; the file kinds and limits behind [자세히] */}
        <p className="k-lead">휴대폰 사진첩에서 고르시면 돼요.</p>
        <details className="k-fold">
          <summary>자세히</summary>
          <ul className="k-small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            <li>찍은 순서대로 이어요. 순서를 바꾸고 싶으시면 다음 물음에 적어 주세요.</li>
            <li>흔들리거나 겹치는 장면은 저희가 골라서 빼요.</li>
            <li>
              mp4·mov 영상과 jpg·heic·png 사진을 받아요. 영상은 모두 합해 {CLIP_MAX_VIDEO_SEC / 60}분, 파일은 {CLIP_MAX_FILES}개까지, 한 파일 4GB까지예요.
            </li>
            <li>올리다 멈춰도 다시 고르시면 이어서 올라가요.</li>
          </ul>
        </details>
        <ClipUpload
          token={token}
          unfinished={unfinished}
          finish={uploadsDone.bind(null, token)}
          keepDays={CLIP_KEEP_DAYS}
          google={gpMode()}
          have={clips.length}
          uploaded={done.length}
        >
          {unfinished.length > 0 && (
            <div className="k-warn" style={{ marginTop: 12 }}>
              {fromPhone.length > 0 && <p style={{ margin: 0 }}>다 올라가지 않은 파일이 {fromPhone.length}개 있어요. 같은 파일을 다시 고르시면 멈춘 곳부터 이어서 올려요.</p>}
              {fromGoogle.length > 0 && (
                <p style={{ margin: 0 }}>Google 포토에서 다 가져오지 못한 파일이 {fromGoogle.length}개 있어요. [Google 포토에서 가져오기]로 같은 것을 다시 고르시면 다시 가져와요.</p>
              )}
              <p className="k-small" style={{ margin: "4px 0 0" }}>필요 없으시면 [빼기]를 누르세요. 그대로 두셔도 이 파일은 빼고 만들어요.</p>
              <ul className="k-cliplist">
                {unfinished.map((u) => (
                  <li key={u.id}>
                    <span className="k-cliplist-t">
                      <b>{u.name}</b>
                      <small>{u.google ? "Google 포토" : mb(u.size)} · 다 올라가지 않았어요</small>
                    </span>
                    <form action={removeClip.bind(null, token, u.id)}>
                      <button className="k-tlink">빼기</button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {done.length > 0 && (
            <>
              <p className="k-label">
                올린 것 {done.length}개{videoSec ? ` · 영상 ${minutes(videoSec)}` : ""}
              </p>
              <ul className="k-cliplist">
                {done.map((c) => {
                  const picked = pickedOf(c);
                  return (
                    <li key={c.id}>
                      <span className="k-cliplist-t">
                        <b>{c.name}</b>
                        <small>
                          {c.kind === "video" ? `영상${c.durationSec ? ` ${mmss(c.durationSec)}` : ""}` : "사진"} · {mb(c.size)}
                          {picked > 0 && (c.kind === "photo" ? " · 꼭 넣을 사진" : ` · 고른 곳 ${minSec(picked)}`)}
                        </small>
                      </span>
                      {picked > 0 && (
                        <form action={clearPick.bind(null, token, c.id)}>
                          <button className="k-tlink">고른 곳 지우기</button>
                        </form>
                      )}
                      <form action={removeClip.bind(null, token, c.id)}>
                        <button className="k-tlink">빼기</button>
                      </form>
                    </li>
                  );
                })}
              </ul>
              {done.some((c) => pickedOf(c) > 0) && <p className="k-mute k-small">[고른 곳 지우기]를 누르시면 그 파일은 저희가 골라요.</p>}
            </>
          )}
        </ClipUpload>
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
        {/* D13 (Tim 2026-12-13): 8 questions (값 is not one); only 1 must be written.
            시니어 UI 2단계 (Tim 2026-12-18): one question on the screen at a time (QSteps), the last one shows the length and the button */}
        <h1>몇 가지만 여쭤 볼게요</h1>
        <p className="k-mute">
          {[videos.length ? `영상 ${videos.length}개${known ? `(${minutes(videoSec)})` : ""}` : "", photos ? `사진 ${photos}장` : ""].filter(Boolean).join(" · ")}, 잘 받았어요.
        </p>

        <QSteps>
          <div>
            <p className="k-qstep-q">어디를 다녀오셨어요?<br />무슨 날이었어요?</p>
            <input className="k-input k-input-left" name="where" defaultValue={a?.where ?? ""} placeholder="예: 플로리다 가족 여행" required maxLength={120} />
          </div>
          <div>
            <p className="k-qstep-q">누구와 함께였어요?</p>
            <div className="k-chips">
              {WHO.map((w) => (
                <label key={w} className="k-chip">
                  <input type="radio" name="who" value={w} defaultChecked={(a?.who ?? "가족") === w} /> {w}
                </label>
              ))}
            </div>
            <p className="k-mute" style={{ margin: "14px 0 0" }}>누구와 가셨는지 적어 주셔도 좋아요. 안 적어도 돼요.</p>
            <input className="k-input k-input-left" name="whoNote" defaultValue={a?.whoNote ?? ""} placeholder="예: 아내, 두 딸" maxLength={120} />
          </div>
          <div>
            <p className="k-qstep-q">어떤 느낌으로 할까요?</p>
            <p className="k-mute">배경 음악을 골라 드려요.</p>
            <div className="k-chips">
              {MOODS.map((m) => (
                <label key={m.k} className="k-chip">
                  <input type="radio" name="mood" value={m.k} defaultChecked={(a?.mood ?? "calm") === m.k} /> {m.name}
                </label>
              ))}
            </div>
          </div>
          <div>
            <p className="k-qstep-q">꼭 넣고 싶은 장면이 있으세요?</p>
            <p className="k-mute">없으면 비워 두고 [다음]을 누르세요.</p>
            <textarea className="k-input" name="must" defaultValue={a?.must ?? ""} rows={2} placeholder="예: 바다에서 아이들이 뛰는 장면" maxLength={300} />
          </div>
          <div>
            <p className="k-qstep-q">빼 주었으면 하는 것이 있으세요?</p>
            <p className="k-mute">없으면 비워 두고 [다음]을 누르세요.</p>
            <textarea className="k-input" name="avoid" defaultValue={a?.avoid ?? ""} rows={2} placeholder="예: 식당 안에서 찍은 것" maxLength={300} />
          </div>
          <div>
            <p className="k-qstep-q">어떤 순서로 이을까요?</p>
            <label className="k-checkrow">
              <input type="radio" name="order" value="time" defaultChecked={(a?.order ?? "time") === "time"} />
              <span>찍은 순서대로 (추천)</span>
            </label>
            <label className="k-checkrow">
              <input type="radio" name="order" value="customer" defaultChecked={a?.order === "customer"} />
              <span>다른 순서로 하고 싶어요</span>
            </label>
            <textarea className="k-input" name="orderNote" defaultValue={a?.orderNote ?? ""} rows={2} placeholder="다른 순서일 때만: 예: 마지막 날 불꽃놀이를 맨 처음에" maxLength={300} />
          </div>
          <div>
            <p className="k-qstep-q">크게 나오지 않았으면 하는 분이 있으세요?</p>
            <p className="k-mute">없으면 비워 두고 [다음]을 누르세요.</p>
            <input className="k-input k-input-left" name="faces" defaultValue={a?.faces ?? ""} placeholder="예: 빨간 모자 쓴 남자분" maxLength={300} />
          </div>
          <div>
            <p className="k-qstep-q">마지막 화면에 넣을 이름이 있으세요?</p>
            <p className="k-mute">적어도 되고 안 적어도 돼요.</p>
            <input className="k-input k-input-left" name="name" defaultValue={a?.name ?? ""} placeholder="예: 김민수 가족" maxLength={60} />
          </div>
          <div>
            <p className="k-qstep-q">{project.paidAt ? "다 답하셨어요" : "이제 편집을 시작할까요?"}</p>
            {(() => {
              // D7 (Tim 2026-12-13): an honest range from the same rule as the edit (hearts.ts clipsTarget): the parts
              // picked + the part left to us (3 · 5 · 10 minutes, filled up to about 80 % with good scenes), at most 20 minutes
              const thin = videoSec < EDIT_RULES.thinUploadSec;
              const hi = Math.min(CLIPS_MAX_SEC, t.target);
              const lo = Math.min(hi, Math.round(t.picked + (thin ? Math.min(30, t.base) : EDIT_RULES.fillShare * t.base)));
              if (!hi || t.over) return null;
              const range = Math.round(lo / 60) >= Math.round(hi / 60) || hi < 60 ? `${minutes(hi)}쯤` : `${minutes(lo)}~${minutes(hi)}쯤`;
              const pLo = clipsPrice(lo).cents;
              const pHi = clipsPrice(hi).cents;
              return (
                <p className="k-note">
                  올리신 것으로 보면 {range} 될 거예요{thin ? ". 좋은 장면이 적으면 더 짧아져요" : ""}.{" "}
                  {!pilot && (pHi <= clipsBaseCents() ? `${CLIPS_FREE_MIN}분까지는 ${dollars(clipsBaseCents())}예요.` : `그러면 ${pLo === pHi ? dollars(pHi) : `${dollars(pLo)}~${dollars(pHi)}`}예요.`)}
                  <br />
                  <span className="k-small">
                    정확한 길이{pilot ? "는" : "와 값은"} 편집본에서 보여 드려요. [이대로 좋아요]를 누르시기 전에는 정해지지 않아요.
                    {thin && " 더 올리시려면 [‹ 이전]을 눌러 주세요."}
                  </span>
                  {!pilot && (
                    <div>
                      <br />
                      <span className="k-small k-mute">
                        {CLIPS_FREE_MIN}분까지 {dollars(clipsBaseCents())}, 1분 늘 때마다 {dollars(clipsPrice(240).cents - clipsBaseCents())}
                      </span>
                    </div>
                  )}
                </p>
              );
            })()}
            {t.picked > 0 && (
              <p className="k-note" style={t.over ? { color: "#b42318", borderColor: "#f3b3ac" } : undefined}>
                고르신 곳이 {t.marked === files.length ? "" : `${t.marked}개 파일에 `}모두 {t.picked < 60 ? `${Math.round(t.picked)}초예요` : `약 ${minutes(Math.round(t.picked / 30) * 30)}이에요`}.{" "}
                {/* D5 (Tim 2026-12-13): the upload screen shows each file's picked length with [고른 곳 지우기] · [빼기] */}
                {t.over ? `${minutes(CLIPS_MAX_SEC)}까지 만들 수 있어요. [‹ 이전]을 누르시고 파일마다 [고른 곳 지우기]나 [빼기]로 줄여 주세요.` : "고르신 곳은 모두 넣어요."}
              </p>
            )}

            <div style={{ marginTop: 20 }}>
              <Submit disabled={t.over}>{project.paidAt ? "저장하기" : pilot ? "무료로 편집 시작하기" : `${dollars(clipsBaseCents())} 결제하고 편집 시작하기`}</Submit>
              {t.over && <p className="k-warn k-small">고르신 곳을 줄이시면 눌러져요.</p>}
            </div>
          </div>
        </QSteps>
        <TzInput />
      </form>,
    );
  }

  // --- waiting ---
  if (WAIT[status]) {
    const [icon, title, body] = WAIT[status];
    return frame(
      <>
        {AUTO.has(status) && <AutoRefresh every={8000} />}
        {SLOW.has(status) && <AutoRefresh every={30000} />}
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
    // D9 (Tim 2026-12-13): the real deadline (48 hours from the text, lib/clips/clock.ts), not "48시간 안에"
    const until = await editDeadline(project.id, project.editAt);
    const fixes = project.editFixes;
    const free = Math.max(0, FREE_EDIT_FIXES - fixes);
    const q = `?t=${encodeURIComponent(token)}`;
    const shownSec = planSec(shown.json as Plan);
    const fixRule = pilot
      ? "시범 기간이라 다시 만들기도 모두 무료예요."
      : `다시 만들기는 ${FREE_EDIT_FIXES}번까지 무료, 그 뒤로는 한 번에 ${dollars(EDIT_FIX_CENTS)}이에요. 지금까지 ${fixes}번 하셨어요.`;
    return frame(
      <>
        <h1>편집본을 보시고 알려 주세요</h1>
        <p className="k-mute">
          배경 음악만 넣은 편집본이에요 ({mmss(shownSec)}). 목소리는 영상이 완성된 뒤에 원하시면 넣을 수 있어요.
          {until && ` ${dayHour(until, ask?.tz || undefined)}까지 말씀이 없으면 이 편집본으로 영상을 완성해요.`}
        </p>
        {(() => {
          // DEC-054 · D4 (Tim 2026-12-13): the length (and price) of what [이대로 좋아요] confirms — the edit on screen;
          // the taps not sent yet show apart, as what a remake would be
          const paid = clipsPrice(project.paidSec ?? 0);
          const line = (sec: number) => {
            const now = clipsPrice(sec);
            const more = Math.max(0, now.cents - paid.cents);
            if (pilot) return minSec(sec);
            return `${minSec(sec)} · ${dollars(Math.max(now.cents, paid.cents))} ${more ? `(이미 내신 ${dollars(paid.cents)} + 완성 때 ${dollars(more)})` : `(이미 내신 ${dollars(paid.cents)}에 들어 있어요)`}`;
          };
          return (
            <p className="k-note k-clips-price">
              <b>이 편집본: {line(shownSec)}</b>
              {pending && (
                <>
                  <br />
                  손보신 대로 다시 만들면: 약 {line(planSec(pending.json as Plan))}
                </>
              )}
              {!pilot && (
                <>
                  <br />
                  <span className="k-small">
                    {CLIPS_FREE_MIN}분까지 {dollars(clipsBaseCents())}, 1분 늘 때마다 {dollars(clipsPrice(240).cents - clipsBaseCents())} · 최대 {minutes(CLIPS_MAX_SEC)}
                  </span>
                </>
              )}
            </p>
          );
        })()}
        <video className="k-video" controls playsInline preload="metadata" src={`/api/file/editdraft/${shown.id}${q}`} />

        {pending ? (
          // D4 (Tim 2026-12-13): taps not sent yet are not dropped quietly — [이대로 좋아요] asks first
          <div className="k-note" style={{ marginTop: 14 }}>
            <b>손보신 것이 있어요: {pending.why || "—"}</b>
            <p className="k-small" style={{ margin: "4px 0 10px" }}>
              아직 영상에는 들어가지 않았어요. 고친 대로 다시 만들까요, 손본 것을 버리고 위 편집본으로 정할까요?{" "}
              {pilot ? "" : free > 0 ? `다시 만들기는 ${free}번 더 무료예요.` : `이번부터 ${dollars(EDIT_FIX_CENTS)}씩 더해져요(마지막에 한 번에).`}
            </p>
            <form action={editRemake.bind(null, token)}>
              <Submit>고친 대로 다시 만들기</Submit>
            </form>
            <form action={editOk.bind(null, token)} style={{ marginTop: 8 }}>
              <Submit className="k-btn k-white">손본 것 버리고 이 편집본으로 확정</Submit>
            </form>
            <form action={editUndoRemove.bind(null, token)} style={{ marginTop: 8 }}>
              <button className="k-tlink">손본 것만 취소하고 더 볼게요</button>
            </form>
          </div>
        ) : (
          <form action={editOk.bind(null, token)} style={{ marginTop: 14 }}>
            <Submit>이대로 좋아요</Submit>
          </form>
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
                {/* Tim 2026-12-13: past 20 minutes the action would stop with an error page — the button is off */}
                <button className="k-tlink" disabled={!c.spare.length || planSec(plan) + c.spare[0].out - c.spare[0].in > CLIPS_MAX_SEC}>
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
          <p className="k-mute k-small">{fixRule}</p>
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
    const voiced = Boolean(plan && (plan.voice === "self" || plan.voice === "typecast") && plan.chapters.some((c) => c.voice?.on));
    return frame(
      <form action={voiceChoose.bind(null, token)}>
        <h1>목소리를 넣을까요?</h1>
        <p className="k-mute">장면마다 짧게 한두 마디를 넣을 수 있어요. 넣을 말은 직접 쓰시거나 고쳐서 정하세요. 값은 같아요.</p>
        {/* D14 (Tim 2026-12-13): the narrators only under [성우 목소리로]; the choice starts at what the video has now */}
        <VoiceChoice
          initial={plan?.voice === "self" || plan?.voice === "typecast" ? plan.voice : "none"}
          pick={project.voicePick ?? "f05"}
          selfLine={`${EDIT_RULES.aiVoiceDraft ? "저희가 초안을 드리면 고쳐서" : "넣을 말을 쓰시고"}, 휴대폰으로 장마다 읽어요`}
          voices={VOICES.map((v) => ({ key: v.key, name: v.name, says: v.says, src: voiceFile(v) }))}
        />
        <div style={{ marginTop: 18 }}>
          <Submit>이렇게 할게요</Submit>
        </div>
        <div style={{ marginTop: 10 }}>
          <button className="k-btn k-white" formAction={voiceKeep.bind(null, token)} formNoValidate>
            {voiced ? "바꾸지 않고 지금 목소리 그대로 두기" : "목소리 넣지 않고 영상으로 돌아가기"}
          </button>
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
          <Waiting icon="✂" title="장마다 넣을 말을 쓰고 있어요" body="1~2분쯤 걸려요." />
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
    // D8 (Tim 2026-12-13): the same check as readingDone — the button is off until every chapter is read
    const left = (await voicesMissing(project.id, plan)).length;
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
              {r && <PlayButton src={`/api/file/read/${r.id}${q}`} label="읽은 것 들어 보기" />}
              <ChapterRecorder token={token} chapter={i} mode="read" maxSec={Math.max(20, Math.round(voiceRoomSec(c) * 2))} videoId={`ch_${i}`} />
            </section>
          );
        })}
        <form action={readingDone.bind(null, token)} style={{ marginTop: 18 }}>
          <Submit disabled={left > 0}>{left > 0 ? `${left}장 더 읽으시면 눌러져요` : "다 읽었어요"}</Submit>
        </form>
        <form action={voiceBackToTexts.bind(null, token)} style={{ marginTop: 10 }}>
          <Submit className="k-btn k-white">넣을 말 고치러 가기</Submit>
        </form>
      </>,
    );
  }

  // --- 10절 영상 확인 ---
  if (status === "clips_final_review") {
    const withVoice = Boolean(plan && (plan.voice === "self" || plan.voice === "typecast") && plan.chapters.some((c) => c.voice?.on));
    // D6 (Tim 2026-12-13): what the text says is done by the worker now — this is the day
    const until = await finalDeadline(project.id);
    return frame(
      <>
        <h1>완성된 영상이에요</h1>
        <p className="k-mute">{withVoice ? "넣으신 목소리와 배경 음악이 들어간 영상이에요." : "배경 음악만 넣은 영상이에요. 원하시면 목소리를 넣을 수 있어요."}</p>
        <video className="k-video" controls playsInline preload="metadata" src={`/api/file/video/${project.id}${q}`} />
        {!pilot && project.extraCents > 0 && <p className="k-mute k-small">추가 {dollars(project.extraCents)}은 받으실 때 한 번에 결제돼요.</p>}
        {until && <p className="k-mute k-small">{day(until, ask?.tz || undefined)}까지 말씀이 없으시면 이대로 마무리해요.</p>}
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
    const until = status === "delivered" && project.deliveredAt ? differentUntil(project.deliveredAt) : null;
    const gone = project.deliveredAt ? new Date(project.deliveredAt.getTime() + CLIP_KEEP_DAYS * 86400000) : null;
    return frame(
      <>
        <h1>영상이 완성됐어요</h1>
        <video className="k-video" controls playsInline preload="metadata" src={`/api/file/video/${project.id}${q}`} />
        <div className="k-stack" style={{ marginTop: 14 }}>
          <VideoShare src={`/api/file/video/${project.id}${q}`} name={project.topic ?? "내 영상"} />
          <a className="k-btn k-white" href={`/api/file/video/${project.id}${q}&dl=1`} download>
            휴대폰에 저장하기
          </a>
        </div>
        {project.clipsGoneAt ? (
          <p className="k-mute k-small">올리신 원본은 지웠어요. 완성된 영상은 계속 받으실 수 있어요.</p>
        ) : (
          gone && <p className="k-mute k-small">올리신 원본 영상은 {day(gone, ask?.tz || undefined)}에 지워요. 완성된 영상은 계속 받으실 수 있어요.</p>
        )}
        {until && stillBefore(until) && (
          <details className="k-fold k-fixfold">
            <summary>다르게 나온 곳이 있나요?</summary>
            <p>잘못된 곳은 {day(until, ask?.tz || undefined)}까지 고쳐 드려요.</p>
            <WordsSheet
              token={token}
              pid={project.id}
              label="다르게 나온 곳이 있어요"
              title="어디가 어떻게 다른가요?"
              hint="예: 3분쯤 나오는 글자가 틀렸어요"
              act={clipsDifferent.bind(null, token)}
            />
          </details>
        )}
      </>,
    );
  }

  return frame(<Waiting icon="" title="준비하고 있어요" body="화면을 새로 열어 주세요." />);
}
