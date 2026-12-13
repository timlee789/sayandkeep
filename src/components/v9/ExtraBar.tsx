import { dollars, isPilotFree } from "@/lib/customer";

/** DEC-043 (견본 v09): the fixes past the free ones so far, always in sight on 5 장면 확인 and 6 영상 확인. */
export async function ExtraBar({ rule, cents, accountId }: { rule: string; cents: number; accountId?: string | null }) {
  // Tim 2026-12-12: pilot customers pay nothing, fixes included
  if (await isPilotFree(accountId)) rule = "시범 기간이라 고치기도 모두 무료예요";
  return (
    <div className="k-xbar">
      <span>
        추가 고치기
        <em>{rule}</em>
      </span>
      <b>{rule.startsWith("시범") ? "무료" : dollars(cents)}</b>
    </div>
  );
}
