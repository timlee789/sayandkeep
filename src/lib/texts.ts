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
 *   video_check     — Tim 2026-12-06: a 7-step video is made — please watch it at 6 영상 확인 (no Tim check before it)
 *   clips_video_check / clips_video_ready — D6 · D15 (Tim 2026-12-13): the same two for ③ 영상 편집, in its own words
 *                     (no YouTube title or description there); clips_video_ready works like video_ready (deliveredAt)
 * There is no SMS service yet (Twilio later, when there are too many to send by hand). So each text
 * is a TextTodo: the admin page lists the due ones with the words and a link to copy, Tim sends
 * them from his phone and presses [보냈어요]; the Mac worker shows an alert when one comes due.
 */

export type TextKind = "pictures_ready" | "pictures_fixed" | "video_ready" | "reading_ready" | "pictures_remind" | "extras_due" | "draft_remind" | "video_check" | "edit_ready" | "clips_reading" | "clips_delete_soon" | "clips_video_check" | "clips_video_ready";
export const TEXT_KINDS: TextKind[] = ["pictures_ready", "pictures_fixed", "video_ready", "reading_ready", "pictures_remind", "extras_due", "draft_remind", "video_check", "edit_ready", "clips_reading", "clips_delete_soon", "clips_video_check", "clips_video_ready"];
export const TEXT_LABEL: Record<TextKind, string> = {
  pictures_ready: "그림 확인 부탁",
  pictures_fixed: "고친 그림 확인 부탁",
  video_ready: "영상 완성 · 받아 가기",
  reading_ready: "대본 읽기 부탁",
  pictures_remind: "그림 아직 안 보심 · 다시 알림",
  extras_due: "추가 고치기 금액 알림 (보내면 카드 청구)",
  draft_remind: "쓰던 이야기 · 1주일 뒤 쉬게 함",
  video_check: "영상 확인 부탁",
  edit_ready: "③ 편집본 확인 부탁 (48시간)",
  clips_reading: "③ 목소리 녹음 부탁",
  clips_delete_soon: "③ 올리신 원본 7일 뒤 지움",
  clips_video_check: "③ 완성본 확인 부탁 (7일)",
  clips_video_ready: "③ 영상 완성 · 받아 가기",
};
/** D15 (Tim 2026-12-13): the "video is done" texts (the story's and ③'s) — both set deliveredAt. */
export const READY: TextKind[] = ["video_ready", "clips_video_ready"];
/** DEC-043/045: texts with no picture clock attached. */
const NO_CLOCK: TextKind[] = ["reading_ready", "pictures_remind", "extras_due", "draft_remind", "video_check", "edit_ready", "clips_reading", "clips_delete_soon", "clips_video_check"];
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
export function textBody(kind: string, link: string, until?: Date | null, cents?: number, photos = false) {
  const k = isKind(kind) ? kind : "pictures_ready";
  // Screen C (C4): no scene pictures — the same texts ask for photos instead (optional)
  if (photos && k === "pictures_ready") return `[SayAndKeep] 영상 준비가 거의 끝났어요. 영상에 넣고 싶은 사진이 있으면 ${PICTURE_HOURS_WORD} 안에 넣어 주세요. 안 넣으셔도 돼요. 영상 화면도 미리 보실 수 있어요.\n${link}`;
  if (photos && k === "pictures_remind")
    return `[SayAndKeep] 영상에 넣을 사진을 아직 안 보셨어요. ${until ? `${koWhen(until)}까지` : "오늘 안에"} 넣어 주시면 함께 넣어 드려요. 말씀이 없으시면 사진 없이 영상을 만들어요.\n${link}`;
  if (k === "extras_due")
    return `[SayAndKeep] 영상을 확인해 주셔서 고맙습니다. 무료 범위를 넘은 고치기 ${cents ? `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}` : ""}를 저장해 두신 카드로 받을게요. 궁금하신 점은 [도움]을 눌러 주세요.\n${link}`;
  if (k === "draft_remind") return `[SayAndKeep] 쓰시던 이야기가 있어요. 1주일 안에 이어서 하지 않으시면 쉬는 이야기로 옮겨 둘게요(글은 그대로 있어요). 이어서 하시려면 눌러 주세요.\n${link}`;
  if (k === "pictures_remind")
    return `[SayAndKeep] 장면 그림을 아직 못 보셨어요. ${until ? `${koWhen(until)}까지` : "오늘 안에"} 보시면 고칠 곳을 고쳐 드려요. 말씀이 없으시면 그대로 영상을 만들어요.\n${link}`;
  if (k === "pictures_ready") return `[SayAndKeep] 영상에 들어갈 장면 그림이 나왔어요. ${PICTURE_HOURS_WORD} 안에 보시고 확인해 주세요. 고칠 곳이 있으면 그 화면에서 말씀해 주세요.\n${link}`;
  if (k === "reading_ready") return `[SayAndKeep] 영상 장면이 정해졌어요. 대본을 30초씩 소리 내어 읽어 녹음해 주세요. 조용한 곳에서 해 주시면 좋아요.\n${link}`;
  if (k === "video_check")
    return `[SayAndKeep] 영상이 나왔어요. 끝까지 보시고 괜찮으시면 [좋아요]를 눌러 주세요. 고칠 곳이 있으면 그 화면에서 말씀해 주세요. 7일 안에 말씀이 없으시면 좋다고 보고 마무리해요.\n${link}`;
  // DEC-050 ③ 영상 편집
  // D3 · D9 (Tim 2026-12-13): also sent for a remade edit; the 48 hours count from this text (lib/clips/clock.ts)
  if (k === "edit_ready")
    return `[SayAndKeep] 올려 주신 영상으로 편집본을 만들었어요(배경 음악만). 48시간 안에 보시고 빼거나 고칠 곳을 말씀해 주세요. 말씀이 없으시면 이대로 영상을 완성해 드릴게요.\n${link}`;
  if (k === "clips_video_check")
    return `[SayAndKeep] 영상이 완성됐어요. 끝까지 보시고 괜찮으시면 [좋아요, 받을게요]를 눌러 주세요. 고칠 곳이나 넣고 싶은 목소리가 있으면 그 화면에서 말씀해 주세요. 7일 안에 말씀이 없으시면 이대로 마무리해요.\n${link}`;
  if (k === "clips_video_ready")
    return `[SayAndKeep] 영상을 받으실 수 있어요. 링크를 누르시면 영상을 보고 휴대폰에 내려받으실 수 있어요. YouTube에 올리셔도 돼요.\n${link}`;
  if (k === "clips_reading") return `[SayAndKeep] 장마다 넣을 말을 정하셨어요. 영상을 보시면서 편하게 읽어 녹음해 주세요.\n${link}`;
  if (k === "clips_delete_soon")
    return `[SayAndKeep] 올려 주신 원본 영상·사진은 7일 뒤 지워요. 완성된 영상은 영상 리스트에 그대로 남아요. 원본이 더 필요하시면 [도움]을 눌러 주세요.\n${link}`;
  if (k === "pictures_fixed") return `[SayAndKeep] 고친 그림이 나왔어요. ${PICTURE_HOURS_WORD} 안에 보시고 확인해 주세요.\n${link}`;
  return `[SayAndKeep] 영상이 완성됐어요. 고객님 YouTube에 올리는 법과 제목·설명을 준비했어요.\n${link}`;
}

/** A new text to send. Older picture texts still waiting are not needed any more. */
export async function addText(projectId: string, kind: TextKind) {
  if (await db.project.count({ where: { id: projectId, erasedAt: { not: null } } })) return null; // the customer erased it
  if (NO_CLOCK.includes(kind)) {
    // no clock: the pictures' hours start when the pictures are in (a reminder does not move them)
  } else if (!READY.includes(kind)) {
    await db.textTodo.updateMany({ where: { projectId, kind: { in: ["pictures_ready", "pictures_fixed", "pictures_remind"] }, status: "due" }, data: { status: "skipped" } });
    await db.project.update({ where: { id: projectId }, data: { picturesAt: new Date() } });
  } else {
    await db.project.update({ where: { id: projectId }, data: { deliveredAt: new Date() } });
    await skipVideoCheck(projectId); // the customer liked it (or 7 days passed) before Tim sent "영상 확인 부탁"
  }
  const t = await db.textTodo.create({ data: { projectId, kind } });
  await logEvent(projectId, "text_due", { kind, id: t.id });
  return t;
}

/** The customer answered before Tim sent it: the picture texts still waiting are dropped. */
export async function skipPictureTexts(projectId: string) {
  await db.textTodo.updateMany({ where: { projectId, kind: { in: ["pictures_ready", "pictures_fixed", "pictures_remind"] }, status: "due" }, data: { status: "skipped" } });
}

/** The customer answered the video before Tim sent "영상 확인 부탁": that text is not needed any more. */
export async function skipVideoCheck(projectId: string) {
  await db.textTodo.updateMany({ where: { projectId, kind: { in: ["video_check", "clips_video_check"] }, status: "due" }, data: { status: "skipped" } });
}

/** Tim pressed [보냈어요]: the clocks (48 hours, 3 days, 30 days) start now. */
export async function markTextSent(id: string) {
  const t = await db.textTodo.findUniqueOrThrow({ where: { id } });
  if (t.status !== "due") return t;
  const now = new Date();
  await db.textTodo.update({ where: { id }, data: { status: "sent", sentAt: now } });
  if (READY.includes(t.kind as TextKind)) await db.project.update({ where: { id: t.projectId }, data: { deliveredAt: now } });
  else if (t.kind === "extras_due") {
    // DEC-043: the customer has been told → the saved card is charged
    const { chargeExtras } = await import("./extras");
    await chargeExtras(t.projectId);
  } else if (!NO_CLOCK.includes(t.kind as TextKind)) await db.project.update({ where: { id: t.projectId }, data: { picturesAt: now } });
  await logEvent(t.projectId, "text_sent", { kind: t.kind, id });
  return t;
}

/**
 * A link for the text: a new sign-in link of the story's teller (other links stay valid, so the
 * phone the customer already uses keeps working). The token is never stored, only its hash.
 */
/** A6 (Tim 2026-12-13): a text's link lives longer than a browser's (365 days), so customer.ts linkFor never switches it off. */
export const TEXT_LINK_DAYS = 400;

export async function textLinkPath(projectId: string) {
  const subject = await db.participant.findFirstOrThrow({ where: { projectId, role: "subject" } });
  const token = newToken();
  await db.accessLink.create({ data: { participantId: subject.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + TEXT_LINK_DAYS * 24 * 3600 * 1000) } });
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
