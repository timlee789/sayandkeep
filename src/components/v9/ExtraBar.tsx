import { dollars } from "@/lib/customer";

/** DEC-043 (견본 v09): the fixes past the free ones so far, always in sight on 5 장면 확인 and 6 영상 확인. */
export function ExtraBar({ rule, cents }: { rule: string; cents: number }) {
  return (
    <div className="k-xbar">
      <span>
        추가 고치기
        <em>{rule}</em>
      </span>
      <b>{dollars(cents)}</b>
    </div>
  );
}
