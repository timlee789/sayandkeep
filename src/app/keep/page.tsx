import { Suspense, type CSSProperties } from "react";
import { redirect } from "next/navigation";
import { Opening, Shell } from "@/components/v9/Shell";
import { KeepShare } from "@/components/v9/KeepShare";
import { ConfirmButton, Submit } from "@/components/v9/Client";
import { currentAccountOnce } from "@/lib/customer";
import { keepList, type KeepItem } from "@/lib/keep/access";
import { familyLinkFor, familyUrl } from "@/lib/keep/family";
import { KEEP, KEPT } from "@/lib/keep/rules";
import { keepInProgress, keepUsage } from "@/lib/keep/story";
import { hideKeep, renameKeepForm, renewFamily, setFamilyHidden } from "./actions";
import { KeepPlayer } from "./KeepPlayer";
import { serviceTag } from "@/lib/services";

/** 내 이야기 보관함 (설계서 4.5): the owner's kept stories. Login needed. */

const small: CSSProperties = { width: "auto", minHeight: 44, padding: "8px 14px", flex: "1 1 auto" };
const row: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 12 };

const day = (d: Date) => {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" }).formatToParts(d);
  return `${p.find((x) => x.type === "month")?.value}월 ${p.find((x) => x.type === "day")?.value}일`;
};
const minutes = (sec: number) => `${Math.max(1, Math.round(sec / 60))}분`;

async function KeepInner({ full }: { full: boolean }) {
  const a = await currentAccountOnce();
  if (!a) redirect("/start");
  // the family address is made while the page is drawn: the share sheet must open inside the tap, with no waiting before it
  const [items, usage, open, code] = await Promise.all([keepList(a.id, { forFamily: false }), keepUsage(a.id), keepInProgress(a.id), familyLinkFor(a.id)]);
  const link = familyUrl(code);
  const kept = items.filter((x) => x.status === KEPT);
  return (
    <Shell who="내 이야기 보관함" back="/my" service={serviceTag({ service: KEEP })}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
        <h1 style={{ margin: 0 }}>내 이야기 보관함</h1>
        <span className="k-mute" style={{ whiteSpace: "nowrap" }}>
          이번 달 {usage.used} / {usage.limit}
        </span>
      </div>
      {full && <p className="k-warn">이번 달은 {usage.limit}개를 다 쓰셨어요. 다음 달 1일에 다시 하실 수 있어요.</p>}
      {open && (
        <a className="k-btn k-primary" href="/api/keep/start" style={{ marginTop: 12 }}>
          이어서 하기
        </a>
      )}
      {kept.map((x) => (
        <Story key={x.id} x={x} />
      ))}
      {!kept.length && !open && <p className="k-mute" style={{ marginTop: 12 }}>아직 간직한 이야기가 없어요.</p>}
      {kept.length > 0 && (
        <a className="k-btn k-white" href="/api/keep/book" style={{ marginTop: 16 }}>
          모든 이야기를 한 권으로 받기 (PDF)
        </a>
      )}
      <div className="k-stack" style={{ marginTop: 12, alignItems: "stretch" }}>
        <KeepShare url={link} />
        <details style={{ alignSelf: "flex-start" }}>
          <summary className="k-tlink">가족 링크</summary>
          <p className="k-mute k-small" style={{ wordBreak: "break-all", userSelect: "all" }}>{link}</p>
          <ConfirmButton
            className="k-tlink"
            label="링크 새로 만들기"
            title="링크를 새로 만들까요?"
            body="지금 링크는 더 이상 열리지 않아요. 새 링크를 다시 보내셔야 해요."
            yes="네, 새로 만들게요"
            no="그대로 둘게요"
            action={renewFamily}
          />
        </details>
      </div>
      <p className="k-mute" style={{ textAlign: "center", marginTop: 18 }}>언제든 녹음과 글을 받으실 수 있어요.</p>
    </Shell>
  );
}

function Story({ x }: { x: KeepItem }) {
  const pieces = x.tellings.map((t) => `/api/keep/file/voice/${t.id}`);
  return (
    <div className="k-card">
      <b style={{ display: "block" }}>{x.title}</b>
      <span className="k-mute">
        {x.keptAt ? `${day(x.keptAt)} · ` : ""}
        {minutes(x.seconds)}
        {x.familyHidden ? " · 가족에게 안 보여요" : ""}
      </span>
      <div style={row}>
        <KeepPlayer pieces={pieces} />
        <a className="k-btn k-white" style={small} href={`/api/keep/file/pdf/${x.id}`}>
          PDF 받기
        </a>
      </div>
      <details style={{ marginTop: 12 }}>
        <summary className="k-tlink">글 읽기</summary>
        <div className="k-text" style={{ marginTop: 8 }}>
          {x.paragraphs.map((t, i) => (
            <p key={i}>{t}</p>
          ))}
        </div>
      </details>
      {x.tellings.length > 0 && (
        <details style={{ marginTop: 4 }}>
          <summary className="k-tlink">조각 받기</summary>
          <div style={row}>
            {x.tellings.map((t, i) => (
              <a key={t.id} className="k-btn k-white" style={small} href={`/api/keep/file/voice/${t.id}?dl=1`}>
                {i + 1}번째 조각
              </a>
            ))}
          </div>
        </details>
      )}
      <details style={{ marginTop: 4 }}>
        <summary className="k-tlink">⋯ 더 보기</summary>
        <div className="k-stack" style={{ marginTop: 8, alignItems: "flex-start" }}>
          <details>
            <summary className="k-tlink">제목 바꾸기</summary>
            <form action={renameKeepForm.bind(null, x.id)} style={row}>
              <input className="k-input" name="title" defaultValue={x.title} maxLength={60} aria-label="제목" style={{ flex: "1 1 180px" }} />
              <Submit className="k-btn k-white" >저장</Submit>
            </form>
          </details>
          <a className="k-tlink" href={`/keep/${x.id}/edit`}>
            글 고치기
          </a>
          <form action={setFamilyHidden.bind(null, x.id, !x.familyHidden)}>
            <button className="k-tlink">{x.familyHidden ? "가족에게 보이기" : "가족에게 안 보이기"}</button>
          </form>
          <ConfirmButton
            className="k-tlink"
            label="지우기"
            title="이 이야기를 지울까요?"
            body="보관함과 가족 화면에서 사라져요. 녹음과 글 파일은 지우지 않고 보관해요. 이번 달 이야기 수에는 그대로 세어요."
            yes="네, 지울게요"
            no="그대로 둘게요"
            action={hideKeep.bind(null, x.id)}
          />
        </div>
      </details>
    </div>
  );
}

export default function KeepPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<Opening />}>
      <Full searchParams={searchParams} />
    </Suspense>
  );
}

async function Full({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  return <KeepInner full={sp.full === "1"} />;
}
