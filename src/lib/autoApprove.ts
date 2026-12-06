import { db } from "./db";
import { logEvent } from "./flow";

/**
 * Design v4 C3 (벤치마킹: 크몽 7일 · 3일 전 알림): once the finished video is sent to the customer,
 * no answer for 7 days counts as [좋아요]. On day 4 the customer should get a text; there is no
 * SMS service yet, so the admin page shows "문자 보낼 차례" and Tim sends it by hand.
 * The clock starts at the latest "video_sent": a comment ([고칠 곳 말하기]) moves the project
 * out of video_customer_review, and sending the fixed video starts a new 7 days.
 * Only v4 projects: their customers are told this on the C1 screen and at A7.
 */
export const AUTO_APPROVE_DAYS = 7;
export const REMIND_AFTER_DAYS = 4; // 3 days before
const DAY = 24 * 60 * 60 * 1000;

export async function videoSentAt(projectId: string) {
  const e = await db.event.findFirst({ where: { projectId, type: "video_sent" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  return e?.createdAt ?? null;
}

export const autoApproveAt = (sent: Date) => new Date(sent.getTime() + AUTO_APPROVE_DAYS * DAY);

/** "12월 11일" in the site's time zone. */
export const koDate = (d: Date) => d.toLocaleDateString("ko-KR", { timeZone: "America/New_York", month: "long", day: "numeric" });

/**
 * The same as the customer pressing [좋아요] (v9actions likeVideo): YouTube pack, then the photo goes.
 * Only if the project is still waiting, so a customer's own answer at the same moment wins.
 */
export async function approveVideoFor(projectId: string, by: "customer" | "auto") {
  const moved = await db.project.updateMany({ where: { id: projectId, status: "video_customer_review" }, data: { status: "youtube_preparing" } });
  if (moved.count === 0) return false;
  await logEvent(projectId, "video_approved", by === "auto" ? { auto: true, days: AUTO_APPROVE_DAYS } : undefined);
  const { settleExtras } = await import("./extras");
  await settleExtras(projectId); // DEC-043: extras once, also when the video is approved by the clock
  const { makeYoutubePack } = await import("./youtube");
  const { deleteCustomerPhotos } = await import("./photoGone");
  await makeYoutubePack(projectId);
  await deleteCustomerPhotos(projectId, "video_approved");
  return true;
}

/** Mac worker, about once a minute: approve what waited 7 days, flag the day-4 texts. */
export async function autoApproveTick(now = new Date()) {
  const waiting = await db.project.findMany({ where: { status: "video_customer_review", making: "v4", flow: "v9" }, select: { id: true, code: true } });
  const approved: string[] = [];
  const remind: string[] = [];
  for (const p of waiting) {
    const sent = await videoSentAt(p.id);
    if (!sent) continue;
    const days = (now.getTime() - sent.getTime()) / DAY;
    if (days >= AUTO_APPROVE_DAYS) {
      if (await approveVideoFor(p.id, "auto")) approved.push(p.code);
    } else if (days >= REMIND_AFTER_DAYS) {
      const done = await db.event.findFirst({ where: { projectId: p.id, type: "auto_approve_reminder_due", createdAt: { gt: sent } }, select: { id: true } });
      if (!done) {
        await logEvent(p.id, "auto_approve_reminder_due", { on: koDate(autoApproveAt(sent)) });
        remind.push(p.code);
      }
    }
  }
  return { approved, remind };
}
