import type { ReactNode } from "react";
import { dollars } from "@/lib/customer";
import { SERVICES, sampleYoutube, type ServiceId } from "@/lib/services";
import { FIX_CENTS, FREE_FIXES } from "@/lib/extras";
import { MIN_SCRIPT_SEC, scriptPrice } from "@/lib/price";
import { SamplePop } from "./SamplePop";
import { Icon } from "./Icons";
import { KeepCard } from "./KeepCard";
import { ClipsArt } from "./HvArt";
import { KEEP_NAME, keepOpenForAll } from "@/lib/keep/rules";

/**
 * Tim 2026-12-11: the main page shows the three services at once and starts the one picked.
 * Tim 2026-12-13 (Home 시안 v10, Work _design/HomeAlbum_20261213): each service is its own panel in its own colour
 * (green, navy, brown) — a band with an icon, the name and what the video is made of; the sample as a video card
 * (picture, ▶ bar, length) with handwritten notes on the picture saying what each part is; what to bring; one
 * [시작하기]. Tim 2026-12-15: the two cards left on the home page show drawn icons instead of a big picture (HvArt). No price on the panels: the box under them says the price once for all three.
 */

/** Each service's icon, and its sample's length (the two videos under 이야기 저장하기). */
const LOOK: Record<ServiceId, { icon: ReactNode; length: string }> = {
  story: {
    icon: <path d="M4 20c2-1 3-3 4-6l8-8a2.1 2.1 0 0 1 3 3l-8 8c-3 1-5 2-6 4zM14 8l2 2" />,
    length: "0:49",
  },
  talk: {
    icon: (
      <>
        <circle cx="10" cy="8" r="4" />
        <path d="M3 21c1.2-3.8 3.8-6 7-6s5.8 2.2 7 6M18 6c1 1 1.5 2 1.5 3s-.5 2-1.5 3M20.5 4c1.6 1.6 2.3 3.2 2.3 5s-.7 3.4-2.3 5" />
      </>
    ),
    length: "0:34",
  },
  clips: {
    icon: (
      <>
        <circle cx="6" cy="7" r="3" />
        <circle cx="6" cy="17" r="3" />
        <path d="M8.5 8.5L20 18M8.5 15.5L20 6" />
      </>
    ),
    length: "준비 중",
  },
};

function Svg({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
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
        return (
          <li key={s.id} className={`hv-svc ${s.id}`}>
            <div className="hv-head">
              <span className="hv-ic">
                <Svg>{look.icon}</Svg>
              </span>
              <div>
                <h2>{s.name}</h2>
              </div>
            </div>
            <div className="hv-body">
              <ClipsArt />
              {/* Tim 2026-12-15: the line under the name, said a little more fully under the icons */}
              <ol className="hv-what">
                <li>찍어 두신 영상에서 좋은 장면만 고르기</li>
                <li>배경 음악 넣기</li>
                <li>영상 설명 넣기 (원하시면 내 목소리로)</li>
              </ol>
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
      {/* Tim 2026-12-15: 이야기 저장하기's free line lives here, not on its card; above the three videos' common terms */}
      {keepOpenForAll() && (
        <dl className="hv-keepfree">
          <div>
            <span className="hv-fi">
              <Svg>
                <path d="M9 3h6v10a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" />
              </Svg>
            </span>
            <dt>{KEEP_NAME}</dt>
            <dd>한 달에 이야기 10개까지 무료</dd>
          </div>
        </dl>
      )}
      <h2 id="hv-facts-h">{pilot ? "시범 고객이세요" : "영상 세 가지는 모두 같아요"}</h2>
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
