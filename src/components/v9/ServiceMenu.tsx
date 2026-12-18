import { dollars } from "@/lib/customer";
import { SERVICES, sampleYoutube, type Service } from "@/lib/services";
import { CLIPS_MAX_SEC, MAX_SCRIPT_SEC, MIN_SCRIPT_SEC, clipsPrice, scriptPrice } from "@/lib/price";
import { SamplePop } from "./SamplePop";
import { Icon } from "./Icons";
import { KeepCard } from "./KeepCard";
import { ClipsArt } from "./HvArt";
import { KEEP_NAME, keepOpenForAll } from "@/lib/keep/rules";

/**
 * 시니어 UI 3단계 (Tim 2026-12-18, 검토 U1·U8·U9·U10): the services, the same on the first page and on /new, in the
 * inner screens' clothes (A 옷: ivory, deep green, serif titles). What a first visitor does is 이야기 저장하기 — free and
 * the easiest — so it is the one big card with the one filled button; the three videos follow as plain rows: the
 * sample (▶), the name, one sentence, a white [만들기]. One name for each service everywhere (lib/services.ts).
 * Tim 2026-12-18 (after seeing it): the three videos in one card of their own colour, smaller, so they read as one group
 * apart from 이야기 저장하기.
 * Earlier: Home 시안 v10 (Tim 2026-12-13) — three coloured panels; Tim 2026-12-16 — two cards.
 */
export function ServiceList({ heading = "영상으로도 만들어 드려요" }: { heading?: string }) {
  return (
    <>
      <KeepCard openForAll={keepOpenForAll()} />
      <section className="k-svcs" aria-labelledby="k-svcs-h">
        {/* Tim 2026-12-18: the heading set apart from the rows — a deep green band across the card's top */}
        <h2 id="k-svcs-h" className="k-svcs-h">
          <span className="k-svcs-ic" aria-hidden>
            <Icon name="film" />
          </span>
          {heading}
        </h2>
        <ul>
          {SERVICES.map((s) => (
            <VideoRow key={s.id} s={s} />
          ))}
        </ul>
      </section>
    </>
  );
}

function VideoRow({ s }: { s: Service }) {
  const yt = sampleYoutube(s.id);
  return (
    <li className="k-svc" data-svc={s.id}>
      {s.sample || yt ? (
        <SamplePop name={s.name} youtube={yt} video={s.sample?.video ?? null} poster={s.sample?.img} className="k-svc-pic" label={`${s.name} 견본 보기`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {s.sample?.img && <img src={s.sample.img} alt="" />}
          <span className="k-svc-play" aria-hidden>
            <svg viewBox="0 0 24 24">
              <path d="M8 5l11 7-11 7z" />
            </svg>
          </span>
          <span className="k-svc-tag">견본</span>
        </SamplePop>
      ) : (
        <span className="k-svc-pic k-svc-art">
          <ClipsArt />
        </span>
      )}
      <div className="k-svc-t">
        <h3>{s.name}</h3>
        <p>{s.makeup}</p>
      </div>
      <a className="k-btn k-white k-svc-go" href={`/api/choose?service=${s.id}`} aria-label={`${s.name} 만들기`}>
        만들기
      </a>
    </li>
  );
}

// Tim 2026-12-12: one price for every service ($25 up to 3 minutes, then $2 a minute)
const BASE = dollars(scriptPrice("pictures", MIN_SCRIPT_SEC).cents);
const PER_MIN = dollars(scriptPrice("pictures", MIN_SCRIPT_SEC + 60).cents - scriptPrice("pictures", MIN_SCRIPT_SEC).cents);
const CLIPS_BASE = dollars(clipsPrice(0).cents);
const CLIPS_PER_MIN = dollars(clipsPrice(240).cents - clipsPrice(0).cents);

/** The price, said once under the services (Tim 2026-12-13). A4: a pilot customer reads "무료". */
export function PriceNote({ pilot = false }: { pilot?: boolean }) {
  return (
    <section className="k-prices" aria-labelledby="k-prices-h">
      <h2 id="k-prices-h">{pilot ? "시범 고객은 모두 무료예요" : "가격"}</h2>
      <dl>
        {keepOpenForAll() && (
          <div>
            <dt>{KEEP_NAME}</dt>
            <dd>무료 · 한 달에 이야기 10개까지</dd>
          </div>
        )}
        <div>
          <dt>영상</dt>
          <dd>{pilot ? "시범 기간이라 무료예요" : `3분까지 ${BASE}, 1분 늘 때마다 ${PER_MIN}`}</dd>
        </div>
      </dl>
    </section>
  );
}

/** /price: each service on its own line, from the same numbers. */
export function PriceTable({ pilot = false }: { pilot?: boolean }) {
  const rows: [string, string, string][] = [
    ...(keepOpenForAll() ? ([[KEEP_NAME, "무료", "한 달에 이야기 10개까지"]] as [string, string, string][]) : []),
    ...SERVICES.map((s): [string, string, string] =>
      s.id === "clips"
        ? [s.name, `3분까지 ${CLIPS_BASE}`, `1분 늘 때마다 ${CLIPS_PER_MIN} · ${Math.round(CLIPS_MAX_SEC / 60)}분까지`]
        : [s.name, `3분까지 ${BASE}`, `1분 늘 때마다 ${PER_MIN} · ${MAX_SCRIPT_SEC / 60}분까지`],
    ),
  ];
  return (
    <>
      {pilot && <p className="k-note">시범 고객이세요. 지금은 모두 무료예요.</p>}
      <dl className="k-pricel">
        {rows.map(([name, first, more]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              <b>{first}</b>
              <span>{more}</span>
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
