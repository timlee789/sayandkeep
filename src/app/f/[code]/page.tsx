import { Suspense } from "react";
import type { Metadata } from "next";
import { Opening } from "@/components/v9/Shell";
import { keepTitles } from "@/lib/keep/access";
import { resolveFamily } from "@/lib/keep/family";
import { KeepPartSection, KeepStoryCard, KeepTitleCard } from "@/app/keep/KeepStoryCard";

/**
 * 가족 화면 (설계서 4.6): a family member opens the link — no login. Look, listen, save; nothing to change.
 * It never reads or sets the customer cookie. Not for search engines.
 */
export const metadata: Metadata = { title: "SayAndKeep", robots: { index: false, follow: false } };

const minutes = (sec: number) => `${Math.max(1, Math.round(sec / 60))}분`;

/** Only the logo: no 홈 / 내 영상, no owner actions. */
function Frame({ children }: { children: React.ReactNode }) {
  return (
    // the family sees the purple of 이야기 저장하기, like the owner's 보관함
    <div className="k" data-k data-svc="keep">
      <header>
        <div className="k-bar">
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
  // grouped by title like the owner's 보관함; look, listen, save only (no video, next part or changes)
  const titles = (await keepTitles(fam.accountId, { forFamily: true }))
    .map((t) => ({ ...t, parts: t.parts.filter((x) => x.paragraphs.length) }))
    .filter((t) => t.parts.length);
  const items = titles.flatMap((t) => t.parts);
  const files = (x: (typeof items)[number]) => ({
    pieces: x.tellings.map((t) => `/api/keep/file/voice/${t.id}${q}`),
    pdf: `/api/keep/file/pdf/${x.id}${q}`,
    paragraphs: x.paragraphs,
  });
  return (
    <Frame>
      <h1>{fam.owner ? `${fam.owner}님의 이야기` : "가족의 이야기"}</h1>
      {/* 시니어 UI 2단계 (검토 가족 링크): one line for the family member who opens it */}
      {items.length > 0 && (
        <p className="k-lead">
          {fam.owner ? `${fam.owner}님이 들려주신 이야기예요.` : "가족이 들려주신 이야기예요."}
          {items.some((x) => x.tellings.length > 0) && " [▶ 듣기]를 누르면 목소리로 들을 수 있어요."}
        </p>
      )}
      {titles.map((t) =>
        t.parts.length === 1 ? (
          <KeepStoryCard key={t.parts[0].id} title={t.parts[0].title} meta={minutes(t.parts[0].seconds)} {...files(t.parts[0])} />
        ) : (
          <KeepTitleCard key={t.rootId} title={t.title}>
            {t.parts.map((x) => (
              <KeepPartSection key={x.id} no={x.part} meta={minutes(x.seconds)} kept={files(x)} />
            ))}
          </KeepTitleCard>
        ),
      )}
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
