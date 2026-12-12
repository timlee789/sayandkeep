"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { resolveToken } from "@/lib/access";
import { logEvent } from "@/lib/flow";
import {
  answerFix,
  answerUnclear,
  approveText,
  backFromUnclear,
  backToOwn,
  backToTelling,
  backToTopic,
  stopFixes,
  unparkPolished,
  confirmTopic,
  findFixes,
  heardTopic,
  makeOwn,
  polish,
  redoFix,
  sendOpinion,
  startHearing,
  startScenario,
  keepShort,
  saveCustomerEdit,
  afterLongPaid,
  splitStory,
  readSeconds,
} from "@/lib/story";
import { AI_IMAGE_BASE, AI_VIDEO_BASE, LONG_SEC, applyAddon, cancelStory, openAddon, openStoryPayment, openUpgrade } from "@/lib/customer";
import { aiLimits, lengthFor } from "@/lib/price";
import { MAX_AI_REDOS, maybeReady } from "@/lib/collect";
import { pictureOk, REFUSED_TEXT } from "@/lib/safety";
import { screenC } from "@/lib/talking";
import { addExtra, chargePictureFix, FREE_VIDEO_FIXES, MAX_FIXING, MAX_PICTURE_FIXES, settleExtras, VIDEO_FIX_CENTS } from "@/lib/extras";
import { loadFile } from "@/lib/storage";
import { cleanMark, fixRunning, planFix, queueFix, warmUpPc, type Mark } from "@/lib/sceneFix";
import { runAiJobs } from "@/lib/aiGen";
import { isLook, lockAndStart, writeCharacter } from "@/lib/look";
import { isReader, ownVoicePossible, readerOf } from "@/lib/reader";
import { youtubeLink } from "@/lib/youtubeLink";
import { VOICES, voiceOf } from "@/lib/voices";
import { NARRATOR, ONE_STEP_MAX_SEC, oneStep } from "@/lib/oneStep";
import { scriptReadDone } from "@/lib/scriptRead";
import { approvePictures, picturesUnseen } from "@/lib/pictures";
import { DIFFERENT_DAYS } from "@/lib/texts";

/** Customer UI v9 actions. Every one checks the link and the step it is allowed in. */
async function ctx(token: string, ...statuses: string[]) {
  const found = await resolveToken(token);
  // Tim 2026-12-06: an old page (its link replaced when the story was opened again) says what to do
  if (!found) throw new Error("이 화면은 지난 링크예요. 영상 리스트에서 이야기를 다시 열어 주세요.");
  if (found.participant.role !== "subject" || found.project.flow !== "v9") throw new Error("이 링크로는 할 수 없는 일입니다.");
  if (statuses.length && !statuses.includes(found.project.status)) throw new Error("지금은 할 수 없는 일이에요. 화면을 새로 열어 주세요.");
  return found;
}

const text = (f: FormData, k = "text", max = 20000) => String(f.get(k) ?? "").trim().slice(0, max);

// ① 이야기 ---------------------------------------------------------------

/** ✍ 주제를 글로 쓰기 */
export async function writeTopic(token: string, formData: FormData) {
  const { project, participant } = await ctx(token, "telling");
  const t = text(formData, "text", 2000);
  if (!t) return;
  const telling = await db.telling.create({ data: { projectId: project.id, participantId: participant.id, kind: "text", part: "topic", text: t } });
  await heardTopic(project.id, telling.id);
  refresh();
}

export async function sayTopicAgain(token: string) {
  const { project } = await ctx(token, "telling");
  await db.scopeItem.deleteMany({ where: { projectId: project.id, key: "what", confirmed: false } });
  refresh();
}

export async function useTopic(token: string) {
  const { project } = await ctx(token, "telling");
  await confirmTopic(project.id);
  refresh();
}

/** ✍ 이야기를 글로 쓰기 */
export async function writeStory(token: string, formData: FormData) {
  const { project, participant } = await ctx(token, "telling");
  const t = text(formData);
  if (!t) return;
  if (oneStep(project)) {
    // Tim 2026-12-11 이야기 넣기: written → the 성우 reads it; not mixed with recordings, up to 10 minutes
    if (project.service === "talk") throw new Error("내가 말하는 영상은 말로 해 주세요.");
    const rows = await db.telling.findMany({ where: { projectId: project.id, part: "story", excluded: false }, select: { kind: true, text: true } });
    if (rows.some((r) => r.kind === "voice")) throw new Error("말로 하신 이야기에는 글을 넣을 수 없어요.");
    if (readSeconds([...rows.map((r) => r.text ?? ""), t].join(" ")) > ONE_STEP_MAX_SEC + 20) throw new Error("영상은 10분까지 만들어요. 조금 줄여 주세요.");
  }
  await db.telling.create({ data: { projectId: project.id, participantId: participant.id, kind: "text", part: "story", text: t } });
  await logEvent(project.id, "telling", { kind: "text", part: "story" });
  refresh();
}

/** [방금 녹음 다시 하기] (Tim 2026-12-04): the last story recording is left out, then the customer says it again. */
export async function dropLastStory(token: string, tellingId: string) {
  const { project } = await ctx(token, "telling");
  const last = await db.telling.findFirst({ where: { projectId: project.id, part: "story", excluded: false }, orderBy: { createdAt: "desc" } });
  if (!last || last.id !== tellingId) return; // only the newest one, and only if the page is up to date
  await db.telling.update({ where: { id: last.id }, data: { excluded: true } });
  await logEvent(project.id, "telling_dropped", { tellingId: last.id, kind: last.kind });
  refresh();
}

/** Tim 2026-12-11 이야기 넣기 (가): written stories pick only 남자 / 여자 for the 성우. */
export async function pickNarrator(token: string, gender: string) {
  const { project } = await ctx(token, "telling");
  if (!oneStep(project) || project.service === "talk" || (gender !== "m" && gender !== "f")) throw new Error("다시 골라 주세요.");
  await db.project.update({ where: { id: project.id }, data: { narrationVoice: "typecast", voicePick: NARRATOR[gender], tellerGender: gender } });
  await logEvent(project.id, "voice_picked", { key: NARRATOR[gender], gender });
  refresh();
}

/** Tim 2026-12-11: a story said in one's own voice — 남자 / 여자, so the main person in the pictures matches the voice. */
export async function pickTeller(token: string, gender: string) {
  const { project } = await ctx(token, "telling");
  if (!oneStep(project) || (gender !== "m" && gender !== "f")) throw new Error("다시 골라 주세요.");
  await db.project.update({ where: { id: project.id }, data: { tellerGender: gender } });
  await logEvent(project.id, "teller_gender", { gender });
  refresh();
}

/** "다 했어요, 글로 만들어 주세요" */
export async function doneTelling(token: string) {
  const { project } = await ctx(token, "telling");
  if (oneStep(project)) {
    // Tim 2026-12-11 이야기 넣기: the way it was given decides the voice; the text is not shown for review
    const voices = await db.telling.count({ where: { projectId: project.id, part: "story", excluded: false, kind: "voice" } });
    if (!voices && !(project.narrationVoice === "typecast" && voiceOf(project.voicePick))) throw new Error("읽어 드릴 성우 목소리를 골라 주세요.");
    if (voices && project.videoKind !== "talking" && !project.tellerGender) throw new Error("말씀하신 분이 남자인지 여자인지 골라 주세요.");
    if (voices) await db.project.update({ where: { id: project.id }, data: { narrationVoice: "self_original", voicePick: null } });
  }
  // v4: no topic page any more — the topic is named from the story while it is being written (startHearing)
  if (!project.topic && project.making !== "v4") return;
  const n = await db.telling.count({ where: { projectId: project.id, part: "story", excluded: false } });
  if (!n) throw new Error("아직 들려주신 이야기가 없어요.");
  await db.project.update({ where: { id: project.id }, data: { status: "hearing", stage: 5 } });
  after(() => startHearing(project.id));
  refresh();
}

// ② 글 다듬기 -------------------------------------------------------------

export async function unclearOk(token: string, spotId: string) {
  const { project } = await ctx(token, "unclear");
  await answerUnclear(project.id, spotId, "ok");
  if ((await db.project.findUniqueOrThrow({ where: { id: project.id } })).status === "own_making") after(() => makeOwn(project.id));
  refresh();
}

export async function unclearRemove(token: string, spotId: string) {
  const { project } = await ctx(token, "unclear");
  await answerUnclear(project.id, spotId, "removed");
  if ((await db.project.findUniqueOrThrow({ where: { id: project.id } })).status === "own_making") after(() => makeOwn(project.id));
  refresh();
}

export async function unclearFix(token: string, spotId: string, words: string) {
  const { project } = await ctx(token, "unclear");
  const w = words.trim().slice(0, 1000);
  if (!w) return;
  await answerUnclear(project.id, spotId, { fixed: w });
  if ((await db.project.findUniqueOrThrow({ where: { id: project.id } })).status === "own_making") after(() => makeOwn(project.id));
  refresh();
}

/** B1 [🗣 말씀 그대로 쓸게요] (after the confirm) — and the small button on B2. On B1 the text may have been edited. */
export async function useOwnWords(token: string, formData?: FormData) {
  const { project } = await ctx(token, "own_review", "draft_customer_review");
  if (project.status === "own_review" && formData?.has("text")) await saveCustomerEdit(project.id, "own", text(formData));
  await approveText(project.id, "own");
  after(() => startScenario(project.id));
  refresh();
}

/** B1 [✨ AI가 다듬어 주세요] — from the own text as the customer left it (edited or not). */
export async function askPolish(token: string, formData?: FormData) {
  const { project } = await ctx(token, "own_review");
  const edited = formData?.has("text") ? await saveCustomerEdit(project.id, "own", text(formData)) : false;
  await db.draft.updateMany({ where: { projectId: project.id, kind: "own", status: "customer_review" }, data: { status: "superseded" } });
  // an edited own text makes the polished text from before out of date
  if (edited) await db.draft.updateMany({ where: { projectId: project.id, kind: "polished", status: "parked" }, data: { status: "superseded" } });
  // came back from the polished text with "‹ 이전": show it again instead of polishing again
  if (!(await unparkPolished(project.id))) {
    await db.project.update({ where: { id: project.id }, data: { status: "polishing" } });
    after(() => polish(project.id));
  }
  refresh();
}

/** C — the opinion (typed, or said and written down by the recorder). */
export async function giveOpinion(token: string, words: string, sentenceNo: number | null) {
  const { project } = await ctx(token, "draft_customer_review");
  const w = words.trim();
  if (!w) return;
  const id = await sendOpinion(project.id, w, sentenceNo);
  if (id) after(() => findFixes(project.id, id));
  refresh();
}

/** D [좋아요] / [여기가 아니에요] */
export async function fixAnswer(token: string, fixId: string, answer: "ok" | "wrong"): Promise<"next" | "done" | "pick" | "gone"> {
  const { project } = await ctx(token, "fix_review");
  const r = await answerFix(project.id, fixId, answer);
  refresh();
  return r;
}

/** D [다르게 고쳐 주세요] */
export async function fixAgain(token: string, fixId: string, words: string) {
  const { project } = await ctx(token, "fix_review");
  if (!words.trim()) return;
  await redoFix(project.id, fixId, words.trim().slice(0, 1000));
  refresh();
}

/** E — "다듬은 글로 정할까요?" (v4: with the customer's own edits) */
export async function usePolished(token: string, formData?: FormData) {
  const { project } = await ctx(token, "draft_customer_review");
  if (formData?.has("text")) await saveCustomerEdit(project.id, "polished", text(formData));
  await approveText(project.id, "polished");
  after(() => startScenario(project.id));
  refresh();
}

/** On a "담당자가 확인하고 있어요" screen after a failure: try again. */
export async function tryAgain(token: string) {
  const { project } = await ctx(token, "hearing_failed", "draft_failed");
  if (project.status === "draft_failed") {
    await db.project.update({ where: { id: project.id }, data: { status: "polishing" } });
    after(() => polish(project.id));
  } else {
    after(() => startHearing(project.id));
  }
  refresh();
}

// ③ 그림 — design v4 (DEC-034~037): 그림체 · 사진 한 장 · 최종 확인 ------------------------

/** A4s [수채화 방식] / [애니메이션 방식] */
export async function pickLook(token: string, look: string) {
  const { project } = await ctx(token, "look_style");
  if (!isLook(look)) return;
  await db.project.update({ where: { id: project.id }, data: { look, status: "look_photo" } });
  await logEvent(project.id, "look_style", { look });
  refresh();
}

/** A5 without a photo: how they look, said or written. The photo (if any) is no longer used. */
export async function lookWords(token: string, words: string) {
  const { project } = await ctx(token, "look_photo", "look_confirm");
  const w = words.trim().slice(0, 2000);
  if (!w) return;
  await db.project.update({ where: { id: project.id }, data: { lookWords: w, lookPhotoId: null, character: null, characterMeta: Prisma.DbNull, status: "look_confirm" } });
  await logEvent(project.id, "look_words");
  after(() => writeCharacter(project.id));
  refresh();
}

/** A7 [이대로 만들어 주세요] — the lock. From here on the customer is not asked (DEC-035). */
export async function lockLook(token: string, formData: FormData) {
  const { project } = await ctx(token, "look_confirm");
  const talking = project.videoKind === "talking";
  // Tim 2026-12-06: 애니메이션 영상 (7-step picture video) has no photo, so no likeness box
  const anime = project.steps7 && !talking;
  if (!anime && formData.get("likeness") !== "on") throw new Error("네모를 눌러 주세요.");
  if (talking) {
    // DEC-038 ② 말하는 영상: one photo, the customer's own voice (read later, scene by scene) — or, Tim 2026-12-06, the 성우
    if (!project.lookPhotoId) throw new Error("사진 한 장을 올려 주세요.");
    if (project.narrationVoice === "typecast" && VOICES.length && !voiceOf(project.voicePick)) throw new Error("읽어 드릴 성우 목소리를 골라 주세요.");
  } else {
    if (!project.look || (!anime && !project.lookPhotoId && !project.lookWords)) throw new Error("그림체와 사진(또는 모습 설명)이 필요해요.");
    const reader = readerOf(project, await ownVoicePossible(project));
    if (reader === "typecast" && VOICES.length && !voiceOf(project.voicePick)) throw new Error("읽어 드릴 성우 목소리를 골라 주세요.");
  }
  // 애니메이션 영상: a photo uploaded earlier is not used for the pictures (no face reference; the main
  // character is written again from the story, lib/look.ts writeCharacter)
  const noPhoto = anime && project.lookPhotoId ? { aiRefConsent: false, character: null, characterMeta: Prisma.DbNull } : anime ? { aiRefConsent: false } : {};
  await db.project.update({ where: { id: project.id }, data: { likenessOkAt: new Date(), ...noPhoto } });
  // Tim 2026-12-04: payment comes here, right before making. Paid already (older stories) → start at once.
  if (!project.paidAt) {
    if (!project.accountId) throw new Error("담당자에게 말씀해 주세요.");
    const pay = await openStoryPayment(project.accountId, project.id);
    redirect(`/pay?id=${pay.id}`);
  }
  await lockAndStart(project.id);
  refresh();
}

/**
 * DEC-042 D2 A7 "누가 읽어 드릴까요?": 성우 / 제 목소리 그대로 / 제가 다시 읽을게요 (② has no narrator).
 * UI 새 옷 (2026-12-05): the choice is its own screen; then = "confirm" goes on to 이대로 만들까요? (drops ?reader=1).
 */
export async function pickReader(token: string, who: string, then?: string) {
  const { project } = await ctx(token, "look_confirm");
  if (!isReader(who) || (who === "typecast" && ((project.videoKind === "talking" && !project.steps7) || project.service === "talk"))) throw new Error("다시 골라 주세요.");
  if (who === "self_original" && !(await ownVoicePossible(project))) throw new Error("처음 녹음 그대로는 ‘말씀 그대로’ 글을 녹음으로 말씀하신 경우에만 쓸 수 있어요.");
  await db.project.update({ where: { id: project.id }, data: { narrationVoice: who } });
  await logEvent(project.id, "reader_picked", { who });
  if (then === "confirm") redirect(`/p/${encodeURIComponent(token)}`);
  refresh();
}

/**
 * 4 영상 준비 (DEC-045): 그림 영상 / 말하는 영상. The price follows (DEC-043). ② has no narrator — the customer's own
 * voice — so a picked 성우 is cleared and 3 대본 녹음 asks again when there is more than one way to read.
 */
export async function pickKind(token: string, kind: string) {
  const { project } = await ctx(token, "look_confirm");
  if (!project.steps7 || (kind !== "pictures" && kind !== "talking") || project.paidAt) return;
  const clear = kind === "talking" && (project.narrationVoice === "typecast" || !project.narrationVoice);
  await db.project.update({ where: { id: project.id }, data: { videoKind: kind, ...(clear ? { narrationVoice: null } : {}) } });
  await logEvent(project.id, "kind_picked", { kind });
  refresh();
}

/**
 * Tim 2026-12-06: 4 영상 준비 — the popup of 애니메이션 영상 or 내가 들어가는 영상 ends with one button: it sets
 * the kind and goes on to the payment (lockLook). 내가 들어가는 영상 keeps the voice picked at 3 대본 녹음
 * (성우 too), or the customer goes back to read it in their own voice (talkOwnVoice).
 */
export async function startVideo(token: string, kind: string, formData: FormData) {
  const { project } = await ctx(token, "look_confirm");
  if (!project.steps7 || (kind !== "pictures" && kind !== "talking")) throw new Error("다시 골라 주세요.");
  // Tim 2026-12-11: a service picked on the main page fixes the kind
  if (project.service && kind !== project.videoKind) throw new Error("다시 골라 주세요.");
  if (project.videoKind !== kind && !project.paidAt) {
    await db.project.update({ where: { id: project.id }, data: { videoKind: kind } });
    await logEvent(project.id, "kind_picked", { kind });
  }
  await lockLook(token, formData);
}

/** Tim 2026-12-06: 내가 들어가는 영상 → [내 목소리로 녹음하기]: the kind is set and 3 대본 녹음 opens for 내 목소리. */
export async function talkOwnVoice(token: string) {
  const { project } = await ctx(token, "look_confirm");
  if (!project.steps7 || project.paidAt) throw new Error("다시 골라 주세요.");
  await db.project.update({ where: { id: project.id }, data: { videoKind: "talking" } });
  await logEvent(project.id, "kind_picked", { kind: "talking", voice: "self" });
  redirect(`/p/${encodeURIComponent(token)}?reader=1`);
}

/** A7: the narrator, from Tim's Typecast samples (lib/voices.ts). */
export async function pickVoice(token: string, key: string, then?: string) {
  const { project } = await ctx(token, "look_confirm");
  if (!voiceOf(key)) throw new Error("목소리를 다시 골라 주세요.");
  await db.project.update({ where: { id: project.id }, data: { voicePick: key } });
  await logEvent(project.id, "voice_picked", { key });
  if (then === "confirm") redirect(`/p/${encodeURIComponent(token)}`);
  refresh();
}

/** Tim 2026-12-06: 3 대본 녹음 — [성우 목소리] opens a popup of voices; a pick sets 성우 and the voice, then 4 영상 준비. */
export async function pickTypecastVoice(token: string, key: string) {
  const { project } = await ctx(token, "look_confirm");
  if ((project.videoKind === "talking" && !project.steps7) || project.service === "talk" || !voiceOf(key)) throw new Error("목소리를 다시 골라 주세요.");
  await db.project.update({ where: { id: project.id }, data: { narrationVoice: "typecast", voicePick: key } });
  await logEvent(project.id, "reader_picked", { who: "typecast" });
  await logEvent(project.id, "voice_picked", { key });
  redirect(`/p/${encodeURIComponent(token)}`);
}

/** Tim 2026-12-06: 3 대본 녹음 — [내 목소리]: every part of the decided script is read in the popup → 내 목소리, then 4 영상 준비. */
export async function doneScriptRead(token: string) {
  const { project } = await ctx(token, "look_confirm");
  if (!project.steps7 || !(await scriptReadDone(project.id))) throw new Error("아직 읽지 않은 부분이 있어요.");
  await db.project.update({ where: { id: project.id }, data: { narrationVoice: "self_read" } });
  await logEvent(project.id, "reader_picked", { who: "self_read", readFirst: true });
  redirect(`/p/${encodeURIComponent(token)}`);
}

// Tim 2026-12-04: the pictures first, then the video -----------------------------------

/** [이 그림들로 영상 만들어 주세요] */
export async function okPictures(token: string) {
  const { project } = await ctx(token, "pictures_review");
  const done = await approvePictures(project.id, "customer");
  if (!done) throw new Error("그림을 고치고 있어요. 다 되면 눌러 주세요.");
  refresh();
}

/** Tim 2026-12-07: a long story — these 5 scenes are fine, on to the next part. */
export async function okPicturesPart(token: string, part: number) {
  const { project } = await ctx(token, "pictures_review");
  await logEvent(project.id, "pictures_part_ok", { part });
  redirect(`/p/${token}?part=${part + 1}`);
}

/** ② [AI 그림으로 되돌리기]: the customer's own background photo is set aside (Tim 2026-12-05). */
export async function aiBackground(token: string, sceneId: string) {
  const { project } = await ctx(token, "pictures_review");
  const { backgroundScene, dropCustomerBackground } = await import("@/lib/backgroundPhoto");
  const ok = await backgroundScene(project.id, sceneId);
  if ("error" in ok) throw new Error(ok.error);
  const done = await dropCustomerBackground(project.id, sceneId);
  if (done.error) throw new Error(done.error);
  refresh();
}

/** The finished video differs from the approved story or pictures (3 days after the text). */
export async function reportDifferent(token: string, words: string) {
  const { project } = await ctx(token, "delivered");
  const until = project.deliveredAt ? project.deliveredAt.getTime() + DIFFERENT_DAYS * 24 * 3600 * 1000 : 0;
  if (Date.now() > until) throw new Error(`완성하고 ${DIFFERENT_DAYS}일이 지나 받을 수 없어요. 담당자에게 연락해 주세요.`);
  const w = words.trim().slice(0, 2000);
  if (!w) return;
  await db.project.update({ where: { id: project.id }, data: { status: "video_comment", videoComment: w } });
  // DEC-042 D5: pictures never opened → this may be a plain "I don't like it" fix, free for up to 3 scenes
  await logEvent(project.id, "video_different", { words: w, ...((await picturesUnseen(project.id)) ? { unseenFree: true } : {}) });
  refresh();
}

/**
 * DEC-042 D1: the customer put the video on their own YouTube and pastes the link here; the page
 * then offers [가족에게 보내기] with that link. Empty or not a YouTube video link → a plain message.
 */
export async function saveYoutubeLink(token: string, formData: FormData) {
  const { project } = await ctx(token, "delivered", "video_comment");
  const url = youtubeLink(text(formData, "url", 500));
  if (!url) throw new Error("YouTube 영상 주소가 아니에요. YouTube 앱에서 [공유] → [링크 복사]를 누른 뒤 붙여 넣어 주세요.");
  await db.project.update({ where: { id: project.id }, data: { youtubeUrl: url, youtubeAt: new Date() } });
  await logEvent(project.id, "youtube_link", { url });
  refresh();
}

/** [주소 바꾸기]: back to the upload steps to paste another link. */
export async function clearYoutubeLink(token: string) {
  const { project } = await ctx(token, "delivered", "video_comment");
  await db.project.update({ where: { id: project.id }, data: { youtubeUrl: null, youtubeAt: null } });
  refresh();
}

export async function backToStyle(token: string) {
  const { project } = await ctx(token, "look_photo");
  await db.project.update({ where: { id: project.id }, data: { status: "look_style" } });
  refresh();
}
export async function backToPhoto(token: string) {
  const { project } = await ctx(token, "look_confirm");
  await db.project.update({ where: { id: project.id }, data: { status: "look_photo" } });
  refresh();
}

// ④ 영상 · YouTube 올리기 준비 ---------------------------------------------------

/** [좋아요] on the finished video → the YouTube pack is made (DEC-012). */
export async function likeVideo(token: string) {
  const { project } = await ctx(token, "video_customer_review");
  await db.project.update({ where: { id: project.id }, data: { status: "youtube_preparing" } });
  await logEvent(project.id, "video_approved");
  await settleExtras(project.id); // DEC-043: the extras, once — a text first, the card when Tim sends it
  const { makeYoutubePack } = await import("@/lib/youtube");
  after(() => makeYoutubePack(project.id));
  // A5 promise: the photo is deleted once the customer has the video.
  const { deleteCustomerPhotos } = await import("@/lib/photoGone");
  after(() => deleteCustomerPhotos(project.id, "video_approved"));
  refresh();
}

/**
 * Screen C (C4b, design §4-1): at 영상 확인 the customer takes pictures out of the video (photos or AI pictures).
 * Free — not a video fix: the video is only put together again without them (collect.maybeReady → render) and comes
 * back to this page.
 */
export async function takeOutBroll(token: string, form: FormData) {
  const { project } = await ctx(token, "video_customer_review");
  const ids = form.getAll("b").map(String).filter(Boolean);
  if (!ids.length) throw new Error("뺄 사진이나 그림을 골라 주세요.");
  const n = await db.broll.updateMany({ where: { id: { in: ids }, projectId: project.id, status: "placed" }, data: { status: "removed", by: "customer" } });
  if (!n.count) return refresh();
  await logEvent(project.id, "broll_taken_out", { ids, pictures: n.count });
  await db.project.update({ where: { id: project.id }, data: { status: "collecting_assets" } });
  await maybeReady(project.id);
  refresh();
}

export async function retryYoutube(token: string) {
  const { project } = await ctx(token, "youtube_failed");
  await db.project.update({ where: { id: project.id }, data: { status: "youtube_preparing" } });
  const { makeYoutubePack } = await import("@/lib/youtube");
  after(() => makeYoutubePack(project.id));
  refresh();
}

export async function pickThumb(token: string, n: number) {
  const { project } = await ctx(token, "youtube_review");
  if (![0, 1, 2].includes(n)) return;
  await db.youtubePack.update({ where: { projectId: project.id }, data: { thumb: n } });
  refresh();
}

export async function pickTitle(token: string, title: string) {
  const { project } = await ctx(token, "youtube_review");
  const t = title.trim().slice(0, 100);
  if (!t) return;
  await db.youtubePack.update({ where: { projectId: project.id }, data: { title: t } });
  refresh();
}

export async function editDescription(token: string, formData: FormData) {
  const { project } = await ctx(token, "youtube_review");
  const d = text(formData, "text", 5000);
  if (!d) return;
  await db.youtubePack.update({ where: { projectId: project.id }, data: { description: d } });
  refresh();
}

/** "이대로 좋아요" — title, description and thumbnail approved at once. */
export async function approveYoutube(token: string) {
  const { project } = await ctx(token, "youtube_review");
  await db.youtubePack.update({ where: { projectId: project.id }, data: { approvedAt: new Date() } });
  await db.project.update({ where: { id: project.id }, data: { status: "done" } });
  await logEvent(project.id, "youtube_approved");
  refresh();
}

/** The last question (쉬웠어요 / 보통 / 어려웠어요). */
export async function howWasIt(token: string, ease: number) {
  const { project } = await ctx(token, "done");
  if (![1, 2, 3].includes(ease)) return;
  await db.feedback.create({ data: { projectId: project.id, ease } });
  await logEvent(project.id, "feedback");
  refresh();
}

// ③ 장면 ------------------------------------------------------------------

/** [✎ 고칠래요] on one scene (or the whole video flow when sceneId is null). */
export async function sceneComment(token: string, sceneId: string | null, words: string) {
  await ctx(token, "scenario_customer_review");
  const f = new FormData();
  f.set("text", words);
  const { addSceneComment } = await import("./actions");
  await addSceneComment(token, sceneId, f);
}

/** [바꾸기] → pick how one scene is shown, then back to the list. */
export async function chooseSceneV9(token: string, sceneId: string, choice: string) {
  const { project } = await ctx(token, "scene_planning");
  if (choice === "ai_image" || choice === "ai_video") {
    const { aiLeft } = await import("@/lib/scenePlan");
    const left = await aiLeft(project.id, sceneId);
    if ((choice === "ai_image" ? left.images : left.videos) <= 0) redirect(`/p/${token}?scene=${sceneId}&full=${choice}`);
  }
  const { chooseScene } = await import("./actions");
  await chooseScene(token, sceneId, choice);
  redirect(`/p/${token}`);
}

/** Use one of the photos the customer showed for this scene. Choosing it is the permission (DEC-018). */
export async function useShowingForScene(token: string, sceneId: string, showingId: string) {
  const { project } = await ctx(token, "scene_planning");
  const [scene, showing] = await Promise.all([
    db.scene.findFirst({ where: { id: sceneId, scenario: { projectId: project.id, status: "approved" } } }),
    db.showing.findFirst({ where: { id: showingId, projectId: project.id } }),
  ]);
  if (!scene || !showing) return;
  await db.showing.update({ where: { id: showing.id }, data: { familyOk: true, publicOk: true } });
  await db.scene.update({ where: { id: scene.id }, data: { choice: "customer_media", choiceShowingIds: [showing.id] } });
  await logEvent(project.id, "scene_choice", { sceneId, choice: "customer_media", showingId });
  redirect(`/p/${token}`);
}

// ③ 길이와 움직이는 장면 (DEC-021) ------------------------------------------------

/** [3분으로 줄여 주세요] */
export async function lengthShort(token: string) {
  const { project } = await ctx(token, "scenario_length");
  if (await keepShort(project.id)) after(() => startScenario(project.id));
  refresh();
}

/** [$20 더 내고 6분으로 할게요] / [움직이는 장면 3개 더] → the (fake, for now) checkout. */
export async function buyAddon(token: string, kind: "long" | "clips") {
  const { project } = await ctx(token, ...(kind === "long" ? ["scenario_length"] : ["scene_planning"]));
  if (!project.accountId) throw new Error("담당자에게 말씀해 주세요.");
  // Tim 2026-12-04: a story not paid yet chooses 6 minutes now and pays it with the story at the end ($5 more).
  // longPaid then means "6 minutes chosen"; the price at A7 and on the pay page follows targetSec.
  if (kind === "long" && !project.paidAt) {
    await db.project.update({
      where: { id: project.id },
      data: { longPaid: true, targetSec: LONG_SEC, aiImageMax: { increment: AI_IMAGE_BASE }, aiVideoMax: { increment: AI_VIDEO_BASE } },
    });
    if (await afterLongPaid(project.id)) after(() => startScenario(project.id));
    refresh();
    return;
  }
  const pay = await openAddon(project.accountId, project.id, kind);
  redirect(`/pay/checkout?id=${pay.id}&m=card`);
}

// ② 대본 읽기 (DEC-038) ------------------------------------------------------------

/** [좋아요, 이걸로 할게요] on one scene's recording. */
export async function okReading(token: string, assetId: string) {
  const { project } = await ctx(token, "reading");
  const n = await db.sceneAsset.updateMany({ where: { id: assetId, kind: "narration", status: "review", scene: { scenario: { projectId: project.id, status: "approved" } } }, data: { status: "ok" } });
  if (n.count) await logEvent(project.id, "reading_ok", { assetId });
  refresh();
}

/** [다 읽었어요 · 넘어가기] */
export async function doneReading(token: string) {
  const { project } = await ctx(token, "reading");
  const { finishReading } = await import("@/lib/reading");
  if (!(await finishReading(project.id))) throw new Error("아직 [좋아요]를 누르지 않은 장면이 있어요.");
  refresh();
}

// 취소 (DEC-039) --------------------------------------------------------------

/** [취소하고 전액 돌려받기] — only before the pictures start (canCancel). */
export async function cancelMine(token: string) {
  const { project } = await ctx(token);
  if (!project.accountId || !(await cancelStory(project.accountId, project.id))) throw new Error("지금은 취소할 수 없어요. [도움]을 눌러 주세요.");
  redirect(`/p/${token}`);
}

/** DEC-039 [$5 더 내고 6분으로 할게요]: the difference to the longer length. */
export async function lengthUpgrade(token: string, sec: number) {
  const { project } = await ctx(token, "scenario_length");
  if (!project.accountId) throw new Error("담당자에게 말씀해 주세요.");
  const to = lengthFor(sec);
  if (!to || to <= project.targetSec) throw new Error("지금은 할 수 없는 일이에요. 화면을 새로 열어 주세요.");
  // an older story not paid yet: the new length is paid with the story at the end
  if (!project.paidAt) {
    await db.project.update({ where: { id: project.id }, data: { targetSec: to, longPaid: true, ...aiLimits(to) } });
    if (await afterLongPaid(project.id)) after(() => startScenario(project.id));
    refresh();
    return;
  }
  const pay = await openUpgrade(project.accountId, project.id, to);
  if (pay.amountCents === 0) {
    await applyAddon(pay.id, "free");
    if (await afterLongPaid(project.id)) after(() => startScenario(project.id));
    refresh();
    return;
  }
  redirect(`/pay/checkout?id=${pay.id}&m=card`);
}

/** DEC-039 [두 편으로 나눌게요]: this story keeps the first part; the rest waits as a new story to be paid. */
export async function lengthSplit(token: string) {
  const { project } = await ctx(token, "scenario_length");
  if (!project.accountId) throw new Error("담당자에게 말씀해 주세요.");
  await splitStory(project.id);
  refresh();
}

// ④ 영상 ------------------------------------------------------------------

export async function redoPicture(token: string, assetId: string, words: string): Promise<{ refused?: string }> {
  const { project } = await ctx(token, "collecting_assets", "pictures_review");
  const a = await db.sceneAsset.findFirst({ where: { id: assetId, kind: "visual", status: "review", scene: { scenario: { projectId: project.id, status: "approved" } } }, select: { sceneId: true } });
  if (!a) return { refused: "이미 답하신 그림이에요. 화면을 새로 열어 주세요." };
  if (project.steps7) {
    const before = await db.sceneAsset.count({ where: { sceneId: a.sceneId, kind: "visual", status: "redo" } });
    if (before >= MAX_PICTURE_FIXES) return { refused: "이 장면은 고치기를 다 쓰셨어요. 담당자가 연락드릴게요." };
    if (await fixingFull(project.id)) return { refused: FIXING_FULL };
  }
  // Tim 2026-12-06: fixes go to ComfyUI without Tim — a request for an illegal or immoral picture is refused (not counted)
  const safe = await pictureOk(project.id, words, "fix");
  if (!safe.ok) {
    await logEvent(project.id, "content_refused", { assetId, words: words.slice(0, 300), reason: safe.reason });
    return { refused: REFUSED_TEXT };
  }
  const f = new FormData();
  f.set("note", words);
  const { redoAsset } = await import("./actions");
  await redoAsset(token, assetId, f);
  // DEC-043: past the story's free ones → $0.50 (Tim 2026-12-07: redrawing from words counts like any picture fix)
  if (project.steps7) await chargePictureFix(project.id, a.sceneId);
  return {};
}

// ④ 장면 그림 고치기 — 기능 A (설계 v2 2절, DEC-031) -------------------------------

/** An AI picture the customer is looking at (status review) in this project. */
async function pictureToFix(projectId: string, assetId: string) {
  const a = await db.sceneAsset.findFirst({
    where: { id: assetId, kind: "visual", source: "ai", status: "review", scene: { scenario: { projectId, status: "approved" } } },
  });
  if (!a || !a.mime.startsWith("image/")) throw new Error("이미 답하신 그림이에요. 화면을 새로 열어 주세요.");
  const redos = await db.sceneAsset.count({ where: { sceneId: a.sceneId, kind: "visual", status: "redo" } });
  if (redos >= (await redoLimit(projectId))) throw new Error("이 장면은 고치기를 다 쓰셨어요. 담당자가 연락드릴게요.");
  return a;
}

/** DEC-043: a 7-step story can fix past the free ones (they add up, charged at the end); older stories stop at MAX_AI_REDOS. */
async function redoLimit(projectId: string) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { steps7: true } });
  return p.steps7 ? MAX_PICTURE_FIXES : MAX_AI_REDOS;
}

/** Tim 2026-12-07: one customer fixes at most MAX_FIXING scenes at the same time (the one PC is shared). */
const FIXING_FULL = `지금 ${MAX_FIXING}개 장면을 고치고 있어요. 하나가 끝나면 더 고칠 수 있어요.`;
async function fixingFull(projectId: string) {
  const scenes = await db.scene.findMany({ where: { scenario: { projectId, status: "approved" } }, select: { id: true } });
  return (await fixRunning(scenes.map((s) => s.id))).length >= MAX_FIXING;
}

export type FixAnswer = { plan: string; question?: string; found?: Mark | null; mark: Mark; redosLeft: number; refused?: string };

/** A3 → A4: circle + words → "이렇게 고칠게요" (or A4-2 when they do not match). Nothing is changed yet. */
/** A1 "고칠 곳이 있어요" / A6 "아직이에요": wake the PC while the customer circles and talks. */
export async function warmUpForFix(token: string) {
  const { project } = await ctx(token, "collecting_assets", "pictures_review");
  await warmUpPc(project);
}

export async function planSceneFix(token: string, assetId: string, mark: Mark, words: string): Promise<FixAnswer> {
  const { project } = await ctx(token, "collecting_assets", "pictures_review");
  const a = await pictureToFix(project.id, assetId);
  const m = cleanMark(mark);
  const w = words.trim().slice(0, 1000);
  if (!m || !w) throw new Error("고칠 곳과 말씀이 필요해요.");
  if (await fixingFull(project.id)) return { plan: "", mark: m, redosLeft: 0, refused: FIXING_FULL };
  // Tim 2026-12-06: a request for an illegal or immoral picture is refused before anything is planned (not counted)
  const safe = await pictureOk(project.id, w, "fix");
  if (!safe.ok) {
    await logEvent(project.id, "content_refused", { assetId: a.id, words: w.slice(0, 300), reason: safe.reason });
    return { plan: "", mark: m, redosLeft: 0, refused: REFUSED_TEXT };
  }
  const p = await planFix(await loadFile(a.filePath), m, w, project.id);
  await db.sceneAsset.update({
    where: { id: a.id },
    data: {
      mark: m,
      note: w,
      editPlan: p.plan,
      editPrompt: p.prompt,
      editScope: p.scope,
      editAsk: p.match ? Prisma.DbNull : { question: p.question ?? "", found: p.found ?? null },
    },
  });
  await logEvent(project.id, p.match ? "asset_fix_plan" : "asset_fix_ask", { sceneId: a.sceneId });
  const redos = await db.sceneAsset.count({ where: { sceneId: a.sceneId, kind: "visual", status: "redo" } });
  return { plan: p.plan, question: p.match ? undefined : p.question, found: p.found ?? null, mark: m, redosLeft: (await redoLimit(project.id)) - redos };
}

/** A4-2 "네, 그거예요": use the place Claude found instead of the customer's circle. */
export async function acceptFixGuess(token: string, assetId: string): Promise<Mark | null> {
  const { project } = await ctx(token, "collecting_assets", "pictures_review");
  const a = await pictureToFix(project.id, assetId);
  const found = cleanMark((a.editAsk as { found?: Mark } | null)?.found);
  if (found) await db.sceneAsset.update({ where: { id: a.id }, data: { mark: found } });
  return found;
}

/** A4 "네, 고쳐 주세요": counts as one of the two redos (DEC-007 4) and starts the fix on the RTX 5090. */
export async function confirmSceneFix(token: string, assetId: string) {
  const { project } = await ctx(token, "collecting_assets", "pictures_review");
  const a = await pictureToFix(project.id, assetId);
  if (!a.editPrompt || !a.mark) throw new Error("고칠 곳과 말씀을 먼저 알려 주세요.");
  if (await fixingFull(project.id)) throw new Error(FIXING_FULL);
  await db.sceneAsset.update({ where: { id: a.id }, data: { status: "redo" } });
  // DEC-043: past the story's free ones → $0.50, added up and charged once at the end
  if (project.steps7) await chargePictureFix(project.id, a.sceneId);
  await logEvent(project.id, "asset_fix", { sceneId: a.sceneId, plan: a.editPlan });
  if (await queueFix(a.id)) after(() => runAiJobs(project.id));
  refresh();
}

/**
 * Tim 2026-12-07: a Pixabay background (내가 들어가는 영상) is not fixed by circling — the customer asks for
 * another one ([다른 화면으로], words empty) or says what they want ("이런 화면으로"). Counts and is charged like a
 * picture fix; Pixabay again with the words, and ComfyUI draws it when nothing there fits.
 */
export async function changeStock(token: string, assetId: string, words: string): Promise<{ refused?: string }> {
  const { project } = await ctx(token, "collecting_assets", "pictures_review");
  const w = words.trim().slice(0, 500);
  if (w) {
    const safe = await pictureOk(project.id, w, "fix");
    if (!safe.ok) {
      await logEvent(project.id, "content_refused", { assetId, words: w.slice(0, 300), reason: safe.reason });
      return { refused: REFUSED_TEXT };
    }
  }
  const a = await db.sceneAsset.findFirst({ where: { id: assetId, kind: "visual", tool: "Pixabay", status: "review", scene: { scenario: { projectId: project.id, status: "approved" } } } });
  if (!a) return { refused: "이미 바뀐 화면이에요. 화면을 새로 열어 주세요." };
  const before = await db.sceneAsset.count({ where: { sceneId: a.sceneId, kind: "visual", status: "redo" } });
  if (before >= (await redoLimit(project.id))) return { refused: "이 장면은 고치기를 다 쓰셨어요. 담당자가 연락드릴게요." };
  if (await fixingFull(project.id)) return { refused: FIXING_FULL };
  await db.sceneAsset.update({ where: { id: a.id }, data: { status: "redo", note: w || null } });
  if (project.steps7) await chargePictureFix(project.id, a.sceneId);
  await logEvent(project.id, "stock_change", { sceneId: a.sceneId, words: w || null });
  const { queueScene, revisePrompt } = await import("@/lib/aiGen");
  // the words also go into the drawing, in case nothing on Pixabay fits
  let prompt: string | undefined;
  if (w) {
    const scene = await db.scene.findUniqueOrThrow({ where: { id: a.sceneId } });
    prompt = await revisePrompt(scene.aiPrompt ?? scene.visual, w, true, project.id);
    await db.scene.update({ where: { id: scene.id }, data: { aiPrompt: prompt } });
  }
  if (await queueScene(a.sceneId, prompt, { stock: true, words: w || null, fix: true })) after(() => runAiJobs(project.id));
  refresh();
  return {};
}
export async function nextStock(token: string, assetId: string) {
  await changeStock(token, assetId, "");
}

/** A6 "전 그림이 나아요": back to the picture before the fix (the fix still counts). */
export async function keepBeforeFix(token: string, assetId: string) {
  const { project } = await ctx(token, "collecting_assets", "pictures_review");
  const a = await db.sceneAsset.findFirst({ where: { id: assetId, status: "review", scene: { scenario: { projectId: project.id } } } });
  if (!a?.parentAssetId) throw new Error("이미 답하신 그림이에요. 화면을 새로 열어 주세요.");
  await db.sceneAsset.update({ where: { id: a.id }, data: { status: "rejected" } });
  // The parent row stays "redo" (it counts the request); a copy of it becomes the scene's picture.
  const parent = await db.sceneAsset.findUniqueOrThrow({ where: { id: a.parentAssetId } });
  await db.sceneAsset.create({
    // v4 before the pictures are approved: it stays open to more fixes like every picture on the page
    data: { sceneId: parent.sceneId, kind: "visual", source: parent.source, filePath: parent.filePath, mime: parent.mime, originalName: parent.originalName, tool: parent.tool, status: project.making === "v4" && !project.picturesOkAt ? "review" : "ok", note: "전 그림이 나아요" },
  });
  await logEvent(project.id, "asset_fix_undo", { sceneId: a.sceneId });
  await maybeReady(project.id);
  refresh();
}

export async function videoComment(token: string, words: string): Promise<{ refused?: string }> {
  const { project } = await ctx(token, "video_customer_review");
  // screen C (Tim 2026-12-08): no scene pictures to redraw — the button is hidden; an old page is told why, nothing charged
  if (screenC(project)) return { refused: "사진과 그림은 위에서 바로 뺄 수 있어요. 목소리·말·자막은 앞 단계에서 정하셔서 여기서는 고칠 수 없어요." };
  const w = words.trim();
  if (!w) return {};
  const { skipVideoCheck } = await import("@/lib/texts");
  const toTim = async () => {
    const f = new FormData();
    f.set("text", w);
    const { commentVideo } = await import("./actions");
    await commentVideo(token, f);
  };
  if (!project.steps7) {
    await skipVideoCheck(project.id);
    await toTim();
    return {};
  }
  // Tim 2026-12-06: fixes go to ComfyUI without Tim — a request for an illegal or immoral picture is refused (not counted)
  const safe = await pictureOk(project.id, w, "fix");
  if (!safe.ok) {
    await logEvent(project.id, "content_refused", { video: true, words: w.slice(0, 300), reason: safe.reason });
    return { refused: REFUSED_TEXT };
  }
  // Tim 2026-12-06: picture fixes are made by the AI (redraw → the video again → back to the customer). The voice,
  // the words, the order … were confirmed at the steps before: not fixed here, the customer e-mails Tim instead.
  const { planVideoFix, startVideoFix, notPictureText, UNCLEAR_TEXT } = await import("@/lib/videoFix");
  const plan = await planVideoFix(project.id, w).catch(() => null);
  if (plan && !plan.scenes.length) {
    // nothing to redraw: not counted, not charged, the video stays as it is
    await logEvent(project.id, "video_fix_declined", { words: w.slice(0, 300), other: plan.other, unclear: plan.unclear });
    return { refused: plan.other ? notPictureText() : UNCLEAR_TEXT };
  }
  // DEC-043: the first video fix is free, then $1 each (added up, charged once at the end)
  const done = await db.event.count({ where: { projectId: project.id, type: "video_comment" } });
  if (done >= FREE_VIDEO_FIXES) await addExtra(project.id, VIDEO_FIX_CENTS, "video", { fix: done + 1 });
  await skipVideoCheck(project.id); // the customer has seen it
  if (plan && (await startVideoFix(project.id, w, plan).catch(() => false))) {
    refresh();
    return {};
  }
  // the AI could not be asked or nothing could be queued: Tim reads it, as before
  await toTim();
  return {};
}

// "‹ 이전" ------------------------------------------------------------------

export async function backTopic(token: string) {
  const { project } = await ctx(token, "telling");
  await backToTopic(project.id);
  refresh();
}
export async function backUnclear(token: string) {
  const { project } = await ctx(token, "unclear");
  await backFromUnclear(project.id);
  refresh();
}
export async function backTelling(token: string) {
  const { project } = await ctx(token, "own_review");
  await backToTelling(project.id);
  refresh();
}
export async function backOwn(token: string) {
  const { project } = await ctx(token, "draft_customer_review");
  await backToOwn(project.id);
  refresh();
}
export async function backFixes(token: string) {
  const { project } = await ctx(token, "fix_review");
  await stopFixes(project.id);
  refresh();
}

// Screen C (DEC-049, C4): "사진 넣기" -------------------------------------------------------

/** move a photo to another sentence (or put back one taken out) */
export async function moveBroll(token: string, brollId: string, sceneId: string, sentence: number) {
  const { project } = await ctx(token, "pictures_review");
  const { movePicture } = await import("@/lib/broll");
  const r = await movePicture(project.id, brollId, sceneId, sentence);
  if (r.error) redirect(`/p/${encodeURIComponent(token)}?move=${encodeURIComponent(brollId)}&err=${encodeURIComponent(r.error)}`);
  redirect(`/p/${encodeURIComponent(token)}`);
}

/** take a photo out of the video */
export async function removeBroll(token: string, brollId: string) {
  const { project } = await ctx(token, "pictures_review");
  const { removePicture } = await import("@/lib/broll");
  await removePicture(project.id, brollId);
  redirect(`/p/${encodeURIComponent(token)}`);
}

/** the customer picks the background mood for the whole story ("ai": back to what was chosen for them) */
export async function chooseMood(token: string, mood: string) {
  const { project } = await ctx(token, "pictures_review");
  const { isMood, readMoodPlan } = await import("@/lib/mood");
  const sc = await db.scenario.findFirst({ where: { projectId: project.id, status: "approved" }, orderBy: { version: "desc" } });
  if (!sc) throw new Error("잠시 뒤에 다시 해 주세요.");
  const now = readMoodPlan(sc.mood);
  const ai = now?.by === "ai" ? { main: now.main, changes: now.changes } : now?.ai;
  const plan = mood === "ai" && ai ? { ...ai, by: "ai" as const } : isMood(mood) ? { main: mood, changes: [], by: "customer" as const, ...(ai ? { ai } : {}) } : null;
  if (!plan) throw new Error("분위기를 다시 골라 주세요.");
  await db.scenario.update({ where: { id: sc.id }, data: { mood: JSON.parse(JSON.stringify(plan)) } });
  await logEvent(project.id, "mood_chosen", { mood: plan.main, by: plan.by });
  redirect(`/p/${encodeURIComponent(token)}`);
}

