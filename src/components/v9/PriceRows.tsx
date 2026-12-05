import { dollars } from "@/lib/customer";

type P = { cents: number; list: number; launch: boolean };

/** 3분 · 6분 prices, the regular one crossed out while the launch price lasts (Tim 2026-12-04). */
export function PriceRows({ short, long }: { short: P; long: P }) {
  return (
    <div className="k-price">
      {(
        [
          ["영상 3분까지", short],
          ["영상 6분까지", long],
        ] as const
      ).map(([name, p]) => (
        <div key={name} className="amt">
          <span>{name}</span>
          <span>
            {p.cents < p.list && <s className="k-mute" style={{ fontSize: "calc(var(--fs) * .7)", marginRight: 6 }}>{dollars(p.list)}</s>}
            {dollars(p.cents)}
          </span>
        </div>
      ))}
    </div>
  );
}
