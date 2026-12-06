import { db } from "./db";
import { logEvent } from "./flow";
import { hashToken, newToken } from "./tokens";
import { PICTURE_HOURS_WORD } from "./hours";

/**
 * Tim 2026-12-04: the customer hears from us by text message at three moments:
 *   pictures_ready  — the scene pictures are in: look within PICTURE_HOURS (48 since DEC-042 D5)
 *   pictures_fixed  — the fixed pictures are in: look again (the hours start again)
 *   video_ready     — the video is done: put it on the customer's YouTube (steps, title, description), then share (DEC-042 D1)
 *   reading_ready   — DEC-038 ② the scenes are set: please read the script aloud (no clock attached)
 *   pictures_remind — DEC-042 D5: REMIND_HOURS and the pictures page not opened yet — once a round, the clock stays
 * There is no SMS service yet (Twilio later, when there are too many to send by hand). So each text
 * is a TextTodo: the admin page lists the due ones with the words and a link to copy, Tim sends
 * them from his phone and presses [보냈어요]; the Mac worker shows an alert when one comes due.
 */

export type TextKind = "pictures_ready" | "pictures_fixed" | "video_ready" | "reading_ready" | "pictures_remind";
export const TEXT_KINDS: TextKind[] = ["pictures_ready", "pictures_fixed", "video_ready", "reading_ready", "pictures_remind"];
export const TEXT_LABEL: Record<TextKind, string> = {
  pictures_ready: "그림 확인 부탁",
  pictures_fixed: "고친 그림 확인 부탁",
  video_ready: "영상 완성 · 받아 가기",
  reading_ready: "대본 읽기 부탁",
  pictures_remind: "그림 아직 안 보심 · 다시 알림",
};
export { PICTURE_HOURS, PICTURE_HOURS_WORD, REMIND_HOURS, UNSEEN_FREE_SCENES } from "./hours";

/** "12월 7일 (월) 오후 3시" in Tim's time (the customers are in the U.S. East). */
export function koWhen(d: Date) {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...o }).format(d);
  const h = Number(f({ hour: "numeric", hourCycle: "h23" }));
  const m = Number(f({ minute: "numeric" }));
  const day = d.toLocaleDateString("ko-KR", { timeZone: "America/New_York", month: "long", day: "numeric", weekday: "short" });
  return `${day} ${h < 12 ? "오전" : "오후"} ${h % 12 || 12}시${m ? ` ${m}분` : ""}`;
}
export const DIFFERENT_DAYS = 3; // "다르게 나왔어요" after the video text
export const KEEP_FILES_DAYS = 365; // DEC-044 (Tim 2026-12-06): the finished video stays in 영상 리스트 for a year

/** For pages (server components): time checks live here, not in the render. */
export const minutesSince = (d: Date) => Math.round((Date.now() - d.getTime()) / 60000);
export const stillBefore = (d: Date) => Date.now() <= d.getTime();

const isKind = (k: string): k is TextKind => (TEXT_KINDS as string[]).includes(k);

/** The words of a text. `link` is the full address of the story page; `until` the end of the picture check (remind). */
export function textBody(kind: string, link: string, until?: Date | null) {
  const k = isKind(kind) ? kind : "pictures_ready";
  if (k === "pictures_remind")
    return `[SayAndKeep] 장면 그림을 아직 못 보셨어요. ${until ? `${koWhen(until)}까지` : "오늘 안에"} 보시면 고칠 곳을 고쳐 드려요. 말씀이 없으시면 그대로 영상을 만들어요.\n${link}`;
  if (k === "pictures_ready") return `[SayAndKeep] 영상에 들어갈 장면 그림이 나왔어요. ${PICTURE_HOURS_WORD} 안에 보시고 확인해 주세요. 고칠 곳이 있으면 그 화면에서 말씀해 주세요.\n${link}`;
  if (k === "reading_ready") return `[SayAndKeep] 영상 장면이 정해졌어요. 대본을 30초씩 소리 내어 읽어 녹음해 주세요. 조용한 곳에서 해 주시면 좋아요.\n${link}`;
  if (k === "pictures_fixed") return `[SayAndKeep] 고친 그림이 나왔어요. ${PICTURE_HOURS_WORD} 안에 보시고 확인해 주세요.\n${link}`;
  return `[SayAndKeep] 영상이 완성됐어요. 고객님 YouTube에 올리는 법과 제목·설명을 준비했어요. 올리신 뒤 가족에게 링크를 보내실 수 있어요.\n${link}`;
}

/** A new text to send. Older picture texts still waiting are not needed any more. */
export async function addText(projectId: string, kind: TextKind) {
  if (kind === "reading_ready" || kind === "pictures_remind") {
    // no clock: the pictures' hours start when the pictures are in (a reminder does not move them)
  } else if (kind !== "video_ready") {
    await db.textTodo.updateMany({ where: { projectId, kind: { in: ["pictures_ready", "pictures_fixed", "pictures_remind"] }, status: "due" }, data: { status: "skipped" } });
    await db.project.update({ where: { id: projectId }, data: { picturesAt: new Date() } });
  } else {
    await db.project.update({ where: { id: projectId }, data: { deliveredAt: new Date() } });
  }
  const t = await db.textTodo.create({ data: { projectId, kind } });
  await logEvent(projectId, "text_due", { kind, id: t.id });
  return t;
}

/** The customer answered before Tim sent it: the picture texts still waiting are dropped. */
export async function skipPictureTexts(projectId: string) {
  await db.textTodo.updateMany({ where: { projectId, kind: { in: ["pictures_ready", "pictures_fixed", "pictures_remind"] }, status: "due" }, data: { status: "skipped" } });
}

/** Tim pressed [보냈어요]: the clocks (48 hours, 3 days, 30 days) start now. */
export async function markTextSent(id: string) {
  const t = await db.textTodo.findUniqueOrThrow({ where: { id } });
  if (t.status !== "due") return t;
  const now = new Date();
  await db.textTodo.update({ where: { id }, data: { status: "sent", sentAt: now } });
  if (t.kind === "video_ready") await db.project.update({ where: { id: t.projectId }, data: { deliveredAt: now } });
  else if (t.kind !== "reading_ready" && t.kind !== "pictures_remind") await db.project.update({ where: { id: t.projectId }, data: { picturesAt: now } });
  await logEvent(t.projectId, "text_sent", { kind: t.kind, id });
  return t;
}

/**
 * A link for the text: a new sign-in link of the story's teller (other links stay valid, so the
 * phone the customer already uses keeps working). The token is never stored, only its hash.
 */
export async function textLinkPath(projectId: string) {
  const subject = await db.participant.findFirstOrThrow({ where: { projectId, role: "subject" } });
  const token = newToken();
  await db.accessLink.create({ data: { participantId: subject.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 365 * 24 * 3600 * 1000) } });
  return `/p/${token}`;
}

/** The texts Tim still has to send, oldest first, with the phone number to send to. */
export async function dueTexts() {
  const rows = await db.textTodo.findMany({
    where: { status: "due" },
    orderBy: { createdAt: "asc" },
    include: { project: { select: { id: true, code: true, topic: true, account: { select: { phone: true } } } } },
  });
  return rows;
}
