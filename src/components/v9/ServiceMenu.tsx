import { dollars } from "@/lib/customer";
import { SERVICES, sampleYoutube } from "@/lib/services";
import { FIX_CENTS, FREE_FIXES } from "@/lib/extras";
import { SamplePop } from "./SamplePop";
import { Icon } from "./Icons";

/**
 * Tim 2026-12-11: the main page shows the three services at once and starts the one picked.
 * Tim (then): "글로 된 설명이 너무 많아요" — each card is a picture, a name, what you bring → what you get as icon
 * chips, the voice as chips, the price in one line and one [시작하기]. The rules under the cards are four icons.
 * The next steps follow the service picked (project.service): no second choice of the kind, no 성우 in 2.
 */
export function ServiceMenu({ id = "services" }: { id?: string }) {
  return (
    <section id={id} className="svm" aria-label="영상 고르기">
      <h2>YouTube 영상, 영상 메시지</h2>
      <p className="svm-for">시니어를 위한</p>

      <ol className="svm-list">
        {SERVICES.map((s) => (
          <li key={s.id} className="svm3">
            {/* Tim 2026-12-11: left the sample (twice as big) and "$15부터" under it; right the name, what to bring, [시작하기] */}
            <div className="svm3-left">
              <div className="svm-pic">
                {s.sample ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={s.sample.img} alt={`${s.name} 견본`} loading="lazy" />
                ) : (
                  <span className="svm-pic-icons" aria-hidden>
                    <Icon name="film" />
                    <Icon name="photo" />
                  </span>
                )}
                <SamplePop as="play" name={s.name} youtube={sampleYoutube(s.id)} video={s.sample?.video ?? null} poster={s.sample?.img} />
              </div>
              <p className="svm3-price">
                <b>{dollars(s.base)}</b>부터
              </p>
            </div>
            <div className="svm3-right">
              <h3>{s.name}</h3>
              <p className="svm3-label">준비할 것</p>
              <ul className="svm3-needs">
                {s.brings.map((c) => (
                  <li key={c.label}>
                    <Icon name={c.icon} />
                    {c.label}
                  </li>
                ))}
              </ul>
              <SamplePop as="link" name={s.name} youtube={sampleYoutube(s.id)} video={s.sample?.video ?? null} poster={s.sample?.img} />
              <a className="svm-go svm-own svm3-go" href={`/api/choose?service=${s.id}`}>
                <b>시작하기</b>
              </a>
            </div>
          </li>
        ))}
      </ol>

      <ul className="svm-rules2">
        <li>
          <Icon name="clock" />
          <span>
            <b>3분 기본</b>
            <small>더 길면 1분씩</small>
          </span>
        </li>
        <li>
          <Icon name="speaker" />
          <span>
            <b>목소리 같은 값</b>
            <small>나 · 성우</small>
          </span>
        </li>
        <li>
          <Icon name="redo" />
          <span>
            <b>고치기 무료</b>
            <small>{FREE_FIXES}번, 그 뒤 {dollars(FIX_CENTS)}</small>
          </span>
        </li>
        <li>
          <Icon name="shield" />
          <span>
            <b>전액 환불</b>
            <small>만들기 전엔 언제든</small>
          </span>
        </li>
      </ul>
    </section>
  );
}
