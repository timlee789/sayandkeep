import type { CSSProperties, ReactNode } from "react";
import { dollars } from "@/lib/customer";
import { SERVICES, sampleYoutube, type ServiceId } from "@/lib/services";
import { FIX_CENTS, FREE_FIXES } from "@/lib/extras";
import { MIN_SCRIPT_SEC, scriptPrice } from "@/lib/price";
import { SamplePop } from "./SamplePop";
import { Icon } from "./Icons";
import { KeepCard } from "./KeepCard";
import { keepOpenForAll } from "@/lib/keep/rules";

/**
 * Tim 2026-12-11: the main page shows the three services at once and starts the one picked.
 * Tim 2026-12-13 (Home 시안 v10, Work _design/HomeAlbum_20261213): each service is its own panel in its own colour
 * (green, navy, brown) — a band with an icon, the name and what the video is made of; the sample as a video card
 * (picture, ▶ bar, length) with handwritten notes on the picture saying what each part is; what to bring; one
 * [시작하기]. No price on the panels: the box under them says the price once for all three.
 */

/** Where the handwritten notes sit on each sample picture (percent of the picture), and the sample's length.
 * They fit today's sample pictures (public/samples): a new sample needs new places. */
type Note = { text: ReactNode; at: CSSProperties };
type Arrow = { at: CSSProperties; box: string; d: string };
const LOOK: Record<ServiceId, { icon: ReactNode; notes: Note[]; arrows: Arrow[]; sound: "voice" | "music"; length: string; says: string }> = {
  story: {
    icon: <path d="M4 20c2-1 3-3 4-6l8-8a2.1 2.1 0 0 1 3 3l-8 8c-3 1-5 2-6 4zM14 8l2 2" />,
    notes: [
      { text: <>이야기에 맞는<br />그림</>, at: { left: "4%", top: "6%" } },
      { text: "자막", at: { left: "5%", top: "49%" } },
    ],
    arrows: [{ at: { left: "15%", top: "54%", width: "14%", height: "20%" }, box: "0 0 40 30", d: "M2 2 C 6 20, 20 26, 37 26 M30 21 L37 26 L30 30" }],
    sound: "voice",
    length: "0:49",
    says: "이야기에 맞는 그림과 자막, 그리고 당신의 목소리로 만들어요.",
  },
  talk: {
    icon: (
      <>
        <circle cx="10" cy="8" r="4" />
        <path d="M3 21c1.2-3.8 3.8-6 7-6s5.8 2.2 7 6M18 6c1 1 1.5 2 1.5 3s-.5 2-1.5 3M20.5 4c1.6 1.6 2.3 3.2 2.3 5s-.7 3.4-2.3 5" />
      </>
    ),
    notes: [
      { text: "배경", at: { left: "4%", top: "6%" } },
      { text: "큰 자막", at: { left: "16%", top: "28%" } },
      { text: "말하는 나", at: { left: "28%", top: "76%" } },
    ],
    arrows: [{ at: { left: "54%", top: "72%", width: "16%", height: "12%" }, box: "0 0 40 20", d: "M2 12 C 14 4, 26 4, 38 10 M31 5 L38 10 L31 14" }],
    sound: "voice",
    length: "0:34",
    says: "배경에 큰 자막, 말하는 당신의 모습과 당신의 목소리로 만들어요.",
  },
  clips: {
    icon: (
      <>
        <circle cx="6" cy="7" r="3" />
        <circle cx="6" cy="17" r="3" />
        <path d="M8.5 8.5L20 18M8.5 15.5L20 6" />
      </>
    ),
    notes: [
      { text: "찍어 두신 영상", at: { left: "6%", top: "12%" } },
      { text: "사진", at: { left: "62%", top: "30%" } },
      { text: <>좋은 장면만 골라<br />한 편으로</>, at: { left: "8%", top: "58%" } },
    ],
    arrows: [],
    sound: "music",
    length: "준비 중",
    says: "찍어 두신 영상과 사진에서 좋은 장면만 골라 배경 음악과 함께 한 편으로 만들어요.",
  },
};

const SPEAKER = <path d="M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />;
const MUSIC = (
  <>
    <path d="M9 18V5l11-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="17" cy="16" r="3" />
  </>
);

function Svg({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

/** The picture with its notes, and the player bar under it. */
function Shot({ id, img }: { id: ServiceId; img: string | null }) {
  const look = LOOK[id];
  return (
    <>
      <span className={`hv-shot${img ? "" : " empty"}`} aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {img && <img src={img} alt="" />}
        {look.notes.map((n, i) => (
          <span key={i} className="hv-note" style={n.at}>
            {n.text}
          </span>
        ))}
        {look.arrows.map((a, i) => (
          <svg key={i} className="hv-arrow" style={a.at} viewBox={a.box} preserveAspectRatio="none">
            <path d={a.d} />
          </svg>
        ))}
      </span>
      <span className="hv-bar" aria-hidden>
        <span className="hv-pb">
          <svg viewBox="0 0 24 24">
            <path d="M6 4l14 8-14 8z" />
          </svg>
        </span>
        <span className="hv-sound">
          <Svg>{look.sound === "voice" ? SPEAKER : MUSIC}</Svg>
          <span>{look.sound === "voice" ? "당신의 목소리" : "배경 음악"}</span>
        </span>
        <span className="hv-len">{look.length}</span>
      </span>
    </>
  );
}

/** Under 이야기 저장하기 (home and /new): the two videos a kept story can become. Information only: the sample opens, nothing starts here. */
export function KeepVideos() {
  return (
    <section className="hv-vids" aria-labelledby="hv-vids-h">
      <h3 id="hv-vids-h">저장한 이야기로 이런 영상도 만들 수 있어요</h3>
      <ul>
        {SERVICES.filter((s) => s.id === "story" || s.id === "talk").map((s) => {
          const look = LOOK[s.id];
          const yt = sampleYoutube(s.id);
          return (
            <li key={s.id} className={`hv-vid hv-svc ${s.id}`} data-svc={s.id}>
              <span className="hv-vic">
                <Svg>{look.icon}</Svg>
              </span>
              <span className="hv-vt">
                <b>{s.name}</b>
                <span>{s.makeup}</span>
              </span>
              {(s.sample || yt) && (
                <SamplePop name={s.name} youtube={yt} video={s.sample?.video ?? null} poster={s.sample?.img} className="hv-vthumb" label={`${s.name} 견본 보기`}>
                  <span className="hv-vimg" aria-hidden>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {s.sample?.img && <img src={s.sample.img} alt="" />}
                    <svg viewBox="0 0 24 24">
                      <path d="M7 5l12 7-12 7z" />
                    </svg>
                  </span>
                  <span className="hv-vlen">견본 · {look.length}</span>
                </SamplePop>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ServiceMenu({ id = "services" }: { id?: string }) {
  return (
    <ol id={id} className="hv-menu" aria-label="영상 고르기">
      {/* Tim 2026-12-14: 말씀만 하세요 is the first card (still behind its switch until KEEP_OPEN=all) */}
      <KeepCard openForAll={keepOpenForAll()} variant="home">
        <KeepVideos />
      </KeepCard>
      {/* Tim 2026-12-14: the picture video and the talking video are made from a kept story: they sit under 이야기 저장하기 */}
      {SERVICES.filter((s) => s.id === "clips").map((s) => {
        const look = LOOK[s.id];
        const yt = sampleYoutube(s.id);
        return (
          <li key={s.id} className={`hv-svc ${s.id}`}>
            <div className="hv-head">
              <span className="hv-ic">
                <Svg>{look.icon}</Svg>
              </span>
              <div>
                <h2>{s.name}</h2>
                <p>{s.makeup}</p>
              </div>
            </div>
            <div className="hv-body">
              {s.sample || yt ? (
                <SamplePop
                  name={s.name}
                  youtube={yt}
                  video={s.sample?.video ?? null}
                  poster={s.sample?.img}
                  className="hv-video"
                  label={`${s.name} 견본 보기. ${look.says}`}
                >
                  <Shot id={s.id} img={s.sample?.img ?? null} />
                </SamplePop>
              ) : (
                <div className="hv-video" role="img" aria-label={`${look.says} 견본 영상은 준비 중이에요.`}>
                  <Shot id={s.id} img={null} />
                </div>
              )}
              <p className="hv-need-h">준비하실 것</p>
              <ul className="hv-needs">
                {s.brings.map((c) => (
                  <li key={c.label}>
                    <Icon name={c.icon} />
                    {c.label}
                  </li>
                ))}
              </ul>
              <a className="hv-start" href={`/api/choose?service=${s.id}`}>
                시작하기
              </a>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// Tim 2026-12-12: one price for every service ($25 up to 3 minutes, then $2 a minute)
const BASE = dollars(scriptPrice("pictures", MIN_SCRIPT_SEC).cents);
const PER_MIN = dollars(scriptPrice("pictures", MIN_SCRIPT_SEC + 60).cents - scriptPrice("pictures", MIN_SCRIPT_SEC).cents);

/** Under the panels: what is the same for all three, once (Tim 2026-12-13: the price is said here only). */
export function SameForAll({ pilot = false }: { pilot?: boolean }) {
  // A7 (Tim 2026-12-13): true for all three services (the talking video has no narrator, the edit no pictures);
  // A4: a pilot customer reads "무료" instead of prices
  const rows: [ReactNode, string, string][] = [
    [<g key="i"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></g>, "값", pilot ? "시범 기간이라 모두 무료예요" : `3분까지 ${BASE}, 1분 늘 때마다 ${PER_MIN}`],
    [<path key="i" d="M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7" />, "목소리", "내 목소리 그대로 (그림·편집 영상은 성우도 같은 값)"],
    [<path key="i" d="M4 12a8 8 0 0 1 14-5.3M20 4v5h-5M20 12a8 8 0 0 1-14 5.3M4 20v-5h5" />, "고치기", pilot ? "시범 기간이라 무료예요" : `그림·영상 각각 ${FREE_FIXES}번까지 무료, 그 뒤 한 번에 ${dollars(FIX_CENTS)}`],
    ...(pilot
      ? []
      : ([[<path key="i" d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5" />, "환불", "만들기 시작 전에는 전액 (편집은 결제하면 바로 시작해요)"]] as [ReactNode, string, string][])),
  ];
  return (
    <section className="hv-facts" aria-labelledby="hv-facts-h">
      <div className="hv-tri" aria-hidden>
        <i />
        <i />
        <i />
      </div>
      <h2 id="hv-facts-h">{pilot ? "시범 고객이세요" : "세 가지 모두 같아요"}</h2>
      <dl>
        {rows.map(([icon, k, v]) => (
          <div key={k}>
            <span className="hv-fi">
              <Svg>{icon}</Svg>
            </span>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
