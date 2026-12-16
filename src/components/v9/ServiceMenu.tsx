import type { ReactNode } from "react";
import { dollars } from "@/lib/customer";
import { SERVICES, sampleYoutube, type ServiceId } from "@/lib/services";
import { MIN_SCRIPT_SEC, scriptPrice } from "@/lib/price";
import { SamplePop } from "./SamplePop";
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
    length: "0:47",
  },
  talk: {
    icon: (
      <>
        <circle cx="10" cy="8" r="4" />
        <path d="M3 21c1.2-3.8 3.8-6 7-6s5.8 2.2 7 6M18 6c1 1 1.5 2 1.5 3s-.5 2-1.5 3M20.5 4c1.6 1.6 2.3 3.2 2.3 5s-.7 3.4-2.3 5" />
      </>
    ),
    length: "0:39",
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

/** Under 이야기 저장하기 on /new: the two videos a kept story can become. The sample opens by its picture; [만들기] picks the video first (/api/choose → /video). */
export function KeepVideos() {
  return (
    <section className="hv-vids" aria-labelledby="hv-vids-h">
      <h3 id="hv-vids-h">이런 영상도 만들 수 있어요</h3>
      <ul>
        {SERVICES.filter((s) => s.id === "story" || s.id === "talk").map((s) => {
          const look = LOOK[s.id];
          const yt = sampleYoutube(s.id);
          return (
            <li key={s.id} className={`hv-vid hv-svc ${s.id}`} data-svc={s.id}>
              <span className="hv-vrow">
                <span className="hv-vic">
                  <Svg>{look.icon}</Svg>
                </span>
                <span className="hv-vt">
                  <b>{s.name}</b>
                  <span>{s.makeup}</span>
                </span>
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
              <a className="hv-vgo" href={`/api/choose?service=${s.id}`} aria-label={`${s.name} 만들기`}>
                만들기
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The names on the home card, where they differ from the service's own name (Tim 2026-12-16). */
const HOME_NAME: Partial<Record<ServiceId, string>> = { clips: "내가 찍은 영상 편집하기" };

/**
 * Tim 2026-12-16: two cards — 이야기 저장하기 (the recording kept as sound and writing) and 이야기를 영상으로 (the three
 * videos, each the same: name, sample picture, what it is made of, [만들기]).
 */
export function ServiceMenu({ id = "services" }: { id?: string }) {
  return (
    <ol id={id} className="hv-menu" aria-label="서비스 고르기">
      {/* still behind its switch until KEEP_OPEN=all */}
      <KeepCard openForAll={keepOpenForAll()} variant="home" />
      <li className="hv-svc video">
        <div className="hv-head">
          <span className="hv-ic">
            <Svg>
              <rect x="3" y="6" width="13" height="12" rx="2" />
              <path d="M16 10l5-3v10l-5-3" />
            </Svg>
          </span>
          <div>
            <h2>이야기를 영상으로</h2>
          </div>
        </div>
        <ul className="hv-body hv-mk">
          {SERVICES.map((s) => {
            const look = LOOK[s.id];
            const name = HOME_NAME[s.id] ?? s.name;
            const yt = sampleYoutube(s.id);
            return (
              <li key={s.id} className={`hv-svc ${s.id}`}>
                <h3>{name}</h3>
                <div className="hv-mk-row">
                  {s.sample || yt ? (
                    <SamplePop name={name} youtube={yt} video={s.sample?.video ?? null} poster={s.sample?.img} className="hv-vthumb" label={`${name} 견본 보기`}>
                      <span className="hv-vimg" aria-hidden>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {s.sample?.img && <img src={s.sample.img} alt="" />}
                        <svg viewBox="0 0 24 24">
                          <path d="M7 5l12 7-12 7z" />
                        </svg>
                      </span>
                      <span className="hv-vlen">견본 · {look.length}</span>
                    </SamplePop>
                  ) : (
                    <ClipsArt />
                  )}
                  <p>{s.makeup}</p>
                </div>
                <a className="hv-start" href={`/api/choose?service=${s.id}`} aria-label={`${name} 만들기`}>
                  만들기
                </a>
              </li>
            );
          })}
        </ul>
      </li>
    </ol>
  );
}

// Tim 2026-12-12: one price for every service ($25 up to 3 minutes, then $2 a minute)
const BASE = dollars(scriptPrice("pictures", MIN_SCRIPT_SEC).cents);
const PER_MIN = dollars(scriptPrice("pictures", MIN_SCRIPT_SEC + 60).cents - scriptPrice("pictures", MIN_SCRIPT_SEC).cents);

/** Under the panels: the price, said here only (Tim 2026-12-13). Tim 2026-12-15: two lines only — 이야기 저장하기 and
 * 영상 제작 및 편집; the voice, fixes and refund lines went (refund is on 우리의 약속, fixes and voice in each flow). A4: a pilot customer reads "무료". */
export function SameForAll({ pilot = false }: { pilot?: boolean }) {
  const rows: [string, ReactNode, string, string][] = [
    ...(keepOpenForAll()
      ? ([["keep", <path key="i" d="M9 3h6v10a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" />, KEEP_NAME, "한 달에 이야기 10개까지 무료"]] as [string, ReactNode, string, string][])
      : []),
    [
      "video",
      <g key="i"><rect x="3" y="6" width="13" height="12" rx="2" /><path d="M16 10l5-3v10l-5-3" /></g>,
      "영상 제작 및 편집",
      pilot ? "시범 기간이라 무료예요" : `3분까지 ${BASE}, 1분 늘 때마다 ${PER_MIN}`,
    ],
  ];
  return (
    <section className="hv-facts" aria-labelledby="hv-facts-h">
      <div className="hv-tri" aria-hidden>
        <i />
        <i />
        <i />
        <i />
      </div>
      <h2 id="hv-facts-h">{pilot ? "시범 고객이세요" : "가격"}</h2>
      <dl>
        {rows.map(([id, icon, k, v]) => (
          <div key={id} className={id}>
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
