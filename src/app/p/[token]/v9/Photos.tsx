import Link from "next/link";
import { after } from "next/server";
import { db } from "@/lib/db";
import { isAdmin, type resolveToken } from "@/lib/access";
import { Shell } from "@/components/v9/Shell";
import { ConfirmButton, Submit } from "@/components/v9/Client";
import { AutoRefresh } from "@/components/v9/Recorder";
import { picturesViewed } from "@/lib/pictures";
import { koWhen as when, PICTURE_HOURS } from "@/lib/texts";
import { aiBrollNow, aiPlanning, BROLL, layBroll, placePhotos, sentenceSpans, sentencesOf, storyTimes, timesTotal, usablePhotos } from "@/lib/broll";
import { DEFAULT_MOOD, MOODS, MOOD_LABEL, moodPick, moodStill, readMoodPlan, type Mood } from "@/lib/mood";
import { subtitleScreensC } from "@/lib/talking";
import { customerVoice } from "@/lib/reader";
import { chooseMood, moveBroll, okPictures, removeBroll } from "../v9actions";
import { PhotoAdd } from "./Parts";
import { serviceTag } from "@/lib/services";

type Found = NonNullable<Awaited<ReturnType<typeof resolveToken>>>;
type SP = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
const short = (s: string, n = 26) => (s.length > n ? `${s.slice(0, n)}…` : s);
const moodName = (m: Mood) => MOOD_LABEL[m].split(" — ")[0];

/**
 * Screen C (DEC-049 2·3, design §4·§6): in the place of the scene pictures, "사진 넣기" — a preview of the screen
 * (mood background, the speaking card, the first subtitle), the mood (the customer may pick another), and the
 * customer's photos with the sentence each one comes on (move, take out, add more). No answer for PICTURE_HOURS:
 * the video is made as it is (picturesTick).
 */
export async function PhotosStage({ token, found, who, sp, exit }: { token: string; found: Found; who: string; sp: SP; exit: string }) {
  const { project } = found;
  if (!(await isAdmin())) await picturesViewed(project.id, project.picturesAt);
  const list = `/p/${token}`;
  const frame = (children: React.ReactNode, foot?: React.ReactNode, back?: string) => (
    <Shell who={who} service={serviceTag(found.project)} step={3} foot={foot} back={back ?? exit} map={{ token, status: project.status, hasTopic: true, account: Boolean(project.accountId), making: project.making }}>
      {children}
    </Shell>
  );
  const sc = await db.scenario.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" }, include: { scenes: { orderBy: { order: "asc" } } } });
  if (!sc) return frame(<p>잠시만요.</p>);
  // real times once the worker measured the readings (photos_ready); before that no times are shown
  const { times, real } = await storyTimes(project.id, sc.scenes);
  const total = timesTotal(times);
  const cap = Math.floor(total / BROLL.everySec);
  const { firstNo, lastNo } = layBroll([], times, total);
  const plan = readMoodPlan(sc.mood) ?? { main: DEFAULT_MOOD, changes: [], by: "default" as const };
  const at = (sceneId: string | null, k: number | null) => {
    const i = times.findIndex((t) => t.sceneId === sceneId);
    const sp = i >= 0 && k !== null ? sentenceSpans(times[i].text, times[i].audioSec)[k] : undefined;
    return sp ? { text: sp.text, sec: times[i].start + sp.from, sceneNo: i + 1 } : null;
  };

  // the photos and where they go
  const [photos, rows] = await Promise.all([usablePhotos(project.id), db.broll.findMany({ where: { projectId: project.id, scenarioId: sc.id, kind: "photo" } })]);
  const items = photos.map((p) => ({ p, r: rows.find((x) => x.showingId === p.id) ?? null }));
  const placing = items.filter((x) => !x.r);
  // a placement that never came (the upload's follow-up was lost): ask again
  const now = new Date().getTime();
  if (placing.length && placing.every((x) => now - x.p.createdAt.getTime() > 90_000)) after(() => placePhotos(project.id, { ifIdle: true }));
  const placed = items.filter((x) => x.r?.status === "placed").length;
  // C4b: where the photos are too few, AI pictures (1 a minute in all) — which ones, with the photos as they are now
  const ai = await aiBrollNow(project.id, { times });
  const planning = ai.candidates === 0 && (await aiPlanning(project.id));
  const drawn = [...ai.chosen].sort((x, y) => x.at - y.at);
  const photoUrl = (id: string) => `/api/file/showing/${id}?t=${encodeURIComponent(token)}`;

  // [다른 문장으로]: the sentences a photo may go on
  const moving = one(sp.move);
  const movingRow = moving ? rows.find((r) => r.id === moving) : undefined;
  if (movingRow) {
    const err = one(sp.err);
    const photo = photos.find((p) => p.id === movingRow.showingId);
    return frame(
      <>
        <h1>이 사진이 나올 문장을 골라 주세요</h1>
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoUrl(photo.id)} alt="고르신 사진" style={{ width: "100%", maxHeight: 260, objectFit: "contain", borderRadius: 14, background: "#f3f1ee" }} />
        )}
        <p className="k-mute k-small" style={{ margin: 0 }}>
          그 문장이 들릴 때 사진이 {BROLL.minSec}~{BROLL.maxSec}초 화면 가득 나와요. 첫 장면과 끝 장면에는 넣지 않아요.
        </p>
        {err && <p className="k-warn">{err}</p>}
        <div style={{ display: "grid", gap: 8 }}>
          {times.map((t, i) => {
            if (t.title || !t.text || i === firstNo || i === lastNo) return null;
            return sentencesOf(t.text).map((s, k) => {
              const here = movingRow.sceneId === t.sceneId && movingRow.sentence === k && movingRow.status === "placed";
              const other = rows.find((r) => r.id !== movingRow.id && r.status === "placed" && r.sceneId === t.sceneId && r.sentence === k);
              const a = at(t.sceneId, k);
              return (
                <form key={`${t.sceneId}:${k}`} action={moveBroll.bind(null, token, movingRow.id, t.sceneId, k)}>
                  <button className={`k-btn k-white${here ? " on" : ""}`} disabled={here || Boolean(other)} style={{ width: "100%", justifyContent: "flex-start", textAlign: "left", whiteSpace: "normal" }}>
                    <span className="k-mute k-small" style={{ minWidth: 58, whiteSpace: "nowrap" }}>{a && real ? `약 ${clock(a.sec)}` : ""}</span> {s}
                    {here ? " · 지금 자리" : other ? " · 다른 사진" : ""}
                  </button>
                </form>
              );
            });
          })}
        </div>
      </>,
      <Link href={list} className="k-btn k-white">
        그대로 두기
      </Link>,
      list,
    );
  }

  // [다른 분위기로]: the ten moods
  if (one(sp.mood) === "1") {
    return frame(
      <>
        <h1>배경 분위기를 골라 주세요</h1>
        <p className="k-mute k-small" style={{ margin: 0 }}>
          고르신 분위기의 영상이 이야기 처음부터 끝까지 뒤에 조용히 흘러요.
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
          {MOODS.map((m) => {
            const c = moodPick(m, project.id);
            const on = plan.main === m && !plan.changes.length;
            return (
              <form key={m} action={chooseMood.bind(null, token, m)}>
                <button className={`k-btn k-white${on ? " on" : ""}`} style={{ width: "100%", display: "grid", gap: 6, padding: 8, height: "auto" }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {c && <img src={moodStill(c.id)} alt="" style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "cover", borderRadius: 10 }} />}
                  <span>
                    {moodName(m)}
                    {on ? " · 지금" : ""}
                  </span>
                </button>
              </form>
            );
          })}
        </div>
        {plan.by === "customer" && plan.ai && (
          <form action={chooseMood.bind(null, token, "ai")}>
            <Submit className="k-btn k-white">처음 골라 드린 대로 ({moodName(plan.ai.main)}{plan.ai.changes.length ? ` → ${plan.ai.changes.map((c) => moodName(c.mood)).join(" → ")}` : ""})</Submit>
          </form>
        )}
      </>,
      <Link href={list} className="k-btn k-white">
        그대로 두기
      </Link>,
      list,
    );
  }

  // the main page
  const clip = moodPick(plan.main, project.id);
  // the speaking card (made from the face photo); before it is made, the face photo itself
  const cardSrc = project.talkCardPath
    ? `/api/file/card/${project.id}?t=${encodeURIComponent(token)}`
    : project.lookPhotoId
      ? photoUrl(project.lookPhotoId)
      : null;
  const firstText = times.find((t) => !t.title && t.text)?.text ?? "";
  const firstLines = firstText ? (subtitleScreensC(firstText)[0] ?? []) : [];
  const until = project.picturesAt ? new Date(project.picturesAt.getTime() + PICTURE_HOURS * 3600 * 1000) : null;
  const changes = plan.changes.map((c) => ({ ...c, a: at(c.sceneId, 0) }));
  return frame(
    <>
      {(placing.length > 0 || planning) && <AutoRefresh every={4000} />}
      <h1>사진 넣기</h1>
      <p className="k-mute" style={{ margin: 0 }}>
        영상 준비가 거의 끝났어요. 영상에 넣고 싶은 사진이 있으면 넣어 주세요. 안 넣으셔도 돼요.
      </p>

      {/* the screen as it will look (design §2: card 840 at 990,120 · subtitle 72px around x 495) */}
      <div className="k-card" style={{ display: "grid", gap: 8 }}>
        <b>영상 화면 미리 보기</b>
        <div style={{ position: "relative", aspectRatio: "16 / 9", containerType: "inline-size", borderRadius: 12, overflow: "hidden", background: "#5d7088" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {clip && <img src={moodStill(clip.id)} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />}
          {cardSrc && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={cardSrc}
              alt="말하는 모습"
              style={{ position: "absolute", left: "51.5625%", top: "11.111%", width: "43.75%", aspectRatio: "1 / 1", objectFit: "cover", objectPosition: "top", borderRadius: "1.875cqw", background: "#fff", boxShadow: "0.3cqw 0.6cqw 1.2cqw rgba(0,0,0,0.35)" }}
            />
          )}
          {firstLines.length > 0 && (
            <div style={{ position: "absolute", left: "25.78%", top: "50%", transform: "translate(-50%, -50%)", width: "50%", textAlign: "center", color: "#fff", fontWeight: 700, fontSize: "3.75cqw", lineHeight: 1.35, textShadow: "0 0 0.3cqw #222, 0 0 0.3cqw #222, 0 0.15cqw 0.4cqw rgba(0,0,0,0.6)" }}>
              {firstLines.map((l, k) => (
                <div key={k}>{l}</div>
              ))}
            </div>
          )}
        </div>
        <p className="k-small" style={{ margin: 0 }}>
          배경 분위기: <b style={{ display: "inline", fontSize: "inherit" }}>{moodName(plan.main)}</b>
          {changes.length > 0 && <> → {changes.map((c) => `${moodName(c.mood)}${c.a && real ? ` (약 ${clock(c.a.sec)}부터)` : ""}`).join(" → ")}</>}
        </p>
        <Link href={`${list}?mood=1`} className="k-btn k-white k-small" style={{ justifySelf: "start" }}>
          다른 분위기로
        </Link>
      </div>

      <h2 className="k-h2">넣을 사진 (안 넣으셔도 돼요)</h2>
      <p className="k-mute k-small" style={{ margin: 0 }}>
        사진은 맞는 문장이 들릴 때 {BROLL.minSec}~{BROLL.maxSec}초 화면 가득 나와요. {real ? `이 영상에는 ${cap}장까지 넣을 수 있어요` : `${BROLL.everySec}초에 한 장까지 넣을 수 있어요`}{photos.length ? ` (지금 ${placed}장 들어감)` : ""}.
      </p>
      <PhotoAdd token={token} />
      {items.length > 0 && (
        <div style={{ display: "grid", gap: 10 }}>
          {items.map(({ p, r }) => {
            const a = r?.status === "placed" ? at(r.sceneId, r.sentence) : null;
            return (
              <div key={p.id} className="k-card" style={{ display: "grid", gridTemplateColumns: "112px 1fr", gap: 12, alignItems: "start" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoUrl(p.id)} alt={p.note ?? "보내 주신 사진"} style={{ width: 112, height: 112, objectFit: "cover", borderRadius: 10, background: "#f3f1ee" }} />
                <div style={{ display: "grid", gap: 6 }}>
                  {p.note && <span className="k-mute k-small">{p.note}</span>}
                  {!r ? (
                    <span>✏️ 어느 문장에 넣을지 고르는 중…</span>
                  ) : a ? (
                    <span>
                      ‘{short(a.text)}’ 때 나와요{real && <span className="k-mute k-small"> (약 {clock(a.sec)})</span>}
                    </span>
                  ) : r.status === "removed" ? (
                    <span className="k-mute">빼 두었어요. 영상에 나오지 않아요.</span>
                  ) : (
                    <span>어울리는 문장을 골라 주세요.</span>
                  )}
                  {r && (
                    <div style={{ display: "grid", gridTemplateColumns: r.status !== "removed" ? "1fr auto" : "1fr", gap: 8 }}>
                      <Link href={`${list}?move=${r.id}`} className="k-btn k-white k-small">
                        {r.status === "placed" ? "다른 문장으로" : r.status === "removed" ? "다시 넣기" : "문장 고르기"}
                      </Link>
                      {r.status !== "removed" && (
                        <form action={removeBroll.bind(null, token, r.id)}>
                          <Submit className="k-btn k-white k-small">빼기</Submit>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {drawn.length > 0 ? (
        <div className="k-card" style={{ display: "grid", gap: 6 }}>
          <b>사진이 없는 곳에는 이런 그림을 그려 넣어 드려요</b>
          <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 4 }}>
            {drawn.map((d) => (
              <li key={d.id}>
                {d.row.label ?? short(d.text)}
                {real && <span className="k-mute k-small"> (약 {clock(d.at)})</span>}
              </li>
            ))}
          </ul>
          <span className="k-mute k-small">사진처럼 보이는 그림이고, 사람은 그리지 않아요. 영상을 보시고 마음에 안 들면 뺄 수 있어요.</span>
        </div>
      ) : ai.candidates > 0 && ai.need === 0 ? (
        <p className="k-mute k-small" style={{ margin: 0 }}>넣어 주신 사진이 충분해서 그림은 따로 넣지 않아요.</p>
      ) : null}
      {until && (
        <p className="k-note">
          <b style={{ display: "inline", fontSize: "inherit" }}>{when(until)}</b>까지 말씀이 없으시면 지금 보이는 대로 영상을 만들어요.
        </p>
      )}
    </>,
    placing.length > 0 || planning ? (
      <button type="button" className="k-btn k-primary" disabled>
        {placing.length > 0 ? "사진 자리를 고르는 중…" : "넣을 그림을 고르는 중…"}
      </button>
    ) : (
      <ConfirmButton
        label="이대로 영상 만들어 주세요"
        title="이대로 만들까요?"
        body={`이제 말하는 모습에 ${customerVoice(project.narrationVoice) ? "고객님 목소리" : "성우 목소리"}를 맞추고, 자막${placed || drawn.length ? `과 ${[placed ? `사진 ${placed}장` : "", drawn.length ? `그림 ${drawn.length}장` : ""].filter(Boolean).join(", ")}` : ""}을 넣어 영상을 만들어요. 그 뒤에는 사진을 바꿀 수 없어요.`}
        yes="네, 만들어 주세요"
        action={okPictures.bind(null, token)}
      />
    ),
  );
}
