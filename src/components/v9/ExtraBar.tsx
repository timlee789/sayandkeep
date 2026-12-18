import { dollars, isPilotFree } from "@/lib/customer";

/** DEC-043 (견본 v09): the fixes past the free ones so far, always in sight on 5 장면 확인 and 6 영상 확인. */
export async function ExtraBar({ rule, cents, accountId }: { rule: string; cents: number; accountId?: string | null }) {
  // Tim 2026-12-12: pilot customers pay nothing, fixes included — 시니어 UI 2단계 (검토 장면 확인): so nothing to show them;
  // the card stood between the title and the first picture
  if (await isPilotFree(accountId)) return null;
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
