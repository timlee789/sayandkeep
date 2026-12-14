import { Suspense } from "react";
import type { Metadata } from "next";
import { Opening } from "@/components/v9/Shell";
import { keepList } from "@/lib/keep/access";
import { resolveFamily } from "@/lib/keep/family";
import { KeepPlayer } from "@/app/keep/KeepPlayer";

/**
 * 가족 화면 (설계서 4.6): a family member opens the link — no login. Look, listen, save; nothing to change.
 * It never reads or sets the customer cookie. Not for search engines.
 */
export const metadata: Metadata = { title: "SayAndKeep", robots: { index: false, follow: false } };

const minutes = (sec: number) => `${Math.max(1, Math.round(sec / 60))}분`;

/** Only the logo: no 홈 / 내 영상, no owner actions. */
function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="k" data-k>
      <header>
        <div className="k-brand">
          <span className="k-logo">
            Say<i>&amp;</i>Keep
          </span>
        </div>
      </header>
      <main>{children}</main>
    </div>
  );
}

type Params = Promise<{ code: string }>;

export default function FamilyPage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<Opening />}>
      <Inner params={params} />
    </Suspense>
  );
}

async function Inner({ params }: { params: Params }) {
  const { code } = await params;
  const fam = await resolveFamily(code);
  if (!fam) {
    return (
      <Frame>
        <h1>이 링크는 쓸 수 없어요</h1>
        <p>이 링크는 쓸 수 없어요. 보내 주신 분께 새 링크를 부탁해 주세요.</p>
      </Frame>
    );
  }
  const q = `?f=${encodeURIComponent(code)}`;
  const items = (await keepList(fam.accountId, { forFamily: true })).filter((x) => x.paragraphs.length);
  return (
    <Frame>
      <h1>{fam.owner ? `${fam.owner}님의 이야기` : "가족의 이야기"}</h1>
      {items.map((x) => (
        <div className="k-card" key={x.id}>
          <b style={{ display: "block" }}>{x.title}</b>
          <span className="k-mute">{minutes(x.seconds)}</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 12 }}>
            <KeepPlayer pieces={x.tellings.map((t) => `/api/keep/file/voice/${t.id}${q}`)} />
            <a className="k-btn k-white" style={{ width: "auto", minHeight: 44, padding: "8px 14px", flex: "1 1 auto" }} href={`/api/keep/file/pdf/${x.id}${q}`}>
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
        </div>
      ))}
      {!items.length && <p className="k-mute" style={{ marginTop: 12 }}>아직 보여 드릴 이야기가 없어요.</p>}
      {items.length > 0 && (
        <a className="k-btn k-white" href={`/api/keep/book${q}`} style={{ marginTop: 16 }}>
          모두 한 권으로 받기 (PDF)
        </a>
      )}
      <p className="k-mute" style={{ textAlign: "center", marginTop: 18 }}>SayAndKeep에 간직한 이야기예요</p>
    </Frame>
  );
}
