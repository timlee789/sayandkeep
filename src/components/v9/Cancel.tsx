import { db } from "@/lib/db";
import { resolveTokenOnce } from "@/lib/access";
import { canCancel, dollars } from "@/lib/customer";
import { cancelMine } from "@/app/p/[token]/v9actions";
import { ConfirmButton } from "./Client";

/**
 * DEC-039 (Tim 2026-12-04): until the pictures start, every story screen has a small
 * [취소하고 전액 돌려받기] at the bottom. Shows nothing once the making has started.
 */
export async function CancelStory({ token }: { token: string }) {
  const found = await resolveTokenOnce(token);
  if (!found || found.participant.role !== "subject" || !canCancel(found.project)) return null;
  const p = found.project;
  const sum = await db.payment.aggregate({ _sum: { amountCents: true }, where: { status: "paid", OR: [{ projectId: p.id }, { addonFor: p.id }] } });
  const cents = sum._sum.amountCents ?? 0;
  // Tim 2026-12-12: a free pilot story has nothing to give back
  if (cents === 0) {
    return (
      <div style={{ textAlign: "center", marginTop: 22 }}>
        <ConfirmButton
          className="k-link"
          label="이 이야기 그만하기"
          title="이 이야기를 그만할까요?"
          body={<>이 이야기는 더 만들지 않아요. 그만하면 되돌릴 수 없어요.</>}
          yes="네, 그만할게요"
          no="계속 만들게요"
          action={cancelMine.bind(null, token)}
        />
      </div>
    );
  }
  return (
    <div style={{ textAlign: "center", marginTop: 22 }}>
      <ConfirmButton
        className="k-link"
        label="취소하고 전액 돌려받기"
        title="이 이야기를 취소할까요?"
        body={
          <>
            내신 {dollars(cents)}을 모두 돌려 드려요. 이 이야기는 더 만들지 않아요.
            <br />
            취소하면 되돌릴 수 없어요.
          </>
        }
        yes="네, 취소하고 돌려받을게요"
        no="계속 만들게요"
        action={cancelMine.bind(null, token)}
      />
    </div>
  );
}
