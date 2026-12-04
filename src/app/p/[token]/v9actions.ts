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
} from "@/lib/story";
import { openAddon } from "@/lib/customer";
import { MAX_AI_REDOS, maybeReady } from "@/lib/collect";
import { loadFile } from "@/lib/storage";
import { cleanMark, planFix, queueFix, warmUpPc, type Mark } from "@/lib/sceneFix";
import { runAiJobs } from "@/lib/aiGen";
import { isLook, writeCharacter } from "@/lib/look";

/** Customer UI v9 actions. Every one checks the link and the step it is allowed in. */
async function ctx(token: string, ...statuses: string[]) {
  const found = await resolveToken(token);
  if (!found || found.participant.role !== "subject" || found.project.flow !== "v9") throw new Error("이 링크로는 할 수 없는 일입니다.");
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
  await db.telling.create({ data: { projectId: project.id, participantId: participant.id, kind: "text", part: "story", text: t } });
  await logEvent(project.id, "telling", { kind: "text", part: "story" });
  refresh();
}

/** "다 했어요, 글로 만들어 주세요" */
export async function doneTelling(token: string) {
  const { project } = await ctx(token, "telling");
  if (!project.topic) return;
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

/** B1 [🗣 말씀 그대로 쓸게요] (after the confirm) — and the small button on B2 */
export async function useOwnWords(token: string) {
  const { project } = await ctx(token, "own_review", "draft_customer_review");
  await approveText(project.id, "own");
  after(() => startScenario(project.id));
  refresh();
}

/** B1 [✨ AI가 다듬어 주세요] */
export async function askPolish(token: string) {
  const { project } = await ctx(token, "own_review");
  await db.draft.updateMany({ where: { projectId: project.id, kind: "own", status: "customer_review" }, data: { status: "superseded" } });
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

/** E — "다듬은 글로 정할까요?" */
export async function usePolished(token: string) {
  const { project } = await ctx(token, "draft_customer_review");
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
  if (formData.get("likeness") !== "on") throw new Error("맨 아래 네모를 눌러 주세요.");
  if (!project.look || (!project.lookPhotoId && !project.lookWords)) throw new Error("그림체와 사진(또는 모습 설명)이 필요해요.");
  const now = new Date();
  await db.project.update({ where: { id: project.id }, data: { likenessOkAt: now, lockedAt: now, stage: 6, status: "scenario_generating", narrationVoice: project.narrationVoice ?? "typecast" } });
  await logEvent(project.id, "look_locked", { look: project.look, photo: Boolean(project.lookPhotoId) });
  after(async () => {
    if (!(await db.project.findUniqueOrThrow({ where: { id: project.id } })).character) await writeCharacter(project.id);
    await startScenario(project.id);
  });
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
  const { makeYoutubePack } = await import("@/lib/youtube");
  after(() => makeYoutubePack(project.id));
  // A5 promise: the photo is deleted once the customer has the video.
  const { deleteLookPhoto } = await import("@/lib/photoGone");
  if (project.lookPhotoId) after(() => deleteLookPhoto(project.id, "video_approved"));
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
  const pay = await openAddon(project.accountId, project.id, kind);
  redirect(`/pay/checkout?id=${pay.id}&m=card`);
}

// ④ 영상 ------------------------------------------------------------------

export async function redoPicture(token: string, assetId: string, words: string) {
  await ctx(token, "collecting_assets");
  const f = new FormData();
  f.set("note", words);
  const { redoAsset } = await import("./actions");
  await redoAsset(token, assetId, f);
}

// ④ 장면 그림 고치기 — 기능 A (설계 v2 2절, DEC-031) -------------------------------

/** An AI picture the customer is looking at (status review) in this project. */
async function pictureToFix(projectId: string, assetId: string) {
  const a = await db.sceneAsset.findFirst({
    where: { id: assetId, kind: "visual", source: "ai", status: "review", scene: { scenario: { projectId, status: "approved" } } },
  });
  if (!a || !a.mime.startsWith("image/")) throw new Error("이미 답하신 그림이에요. 화면을 새로 열어 주세요.");
  const redos = await db.sceneAsset.count({ where: { sceneId: a.sceneId, kind: "visual", status: "redo" } });
  if (redos >= MAX_AI_REDOS) throw new Error("이 장면은 고치기를 다 쓰셨어요. 담당자가 연락드릴게요.");
  return a;
}

export type FixAnswer = { plan: string; question?: string; found?: Mark | null; mark: Mark; redosLeft: number };

/** A3 → A4: circle + words → "이렇게 고칠게요" (or A4-2 when they do not match). Nothing is changed yet. */
/** A1 "고칠 곳이 있어요" / A6 "아직이에요": wake the PC while the customer circles and talks. */
export async function warmUpForFix(token: string) {
  const { project } = await ctx(token, "collecting_assets");
  await warmUpPc(project);
}

export async function planSceneFix(token: string, assetId: string, mark: Mark, words: string): Promise<FixAnswer> {
  const { project } = await ctx(token, "collecting_assets");
  const a = await pictureToFix(project.id, assetId);
  const m = cleanMark(mark);
  const w = words.trim().slice(0, 1000);
  if (!m || !w) throw new Error("고칠 곳과 말씀이 필요해요.");
  const p = await planFix(await loadFile(a.filePath), m, w);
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
  return { plan: p.plan, question: p.match ? undefined : p.question, found: p.found ?? null, mark: m, redosLeft: MAX_AI_REDOS - redos };
}

/** A4-2 "네, 그거예요": use the place Claude found instead of the customer's circle. */
export async function acceptFixGuess(token: string, assetId: string): Promise<Mark | null> {
  const { project } = await ctx(token, "collecting_assets");
  const a = await pictureToFix(project.id, assetId);
  const found = cleanMark((a.editAsk as { found?: Mark } | null)?.found);
  if (found) await db.sceneAsset.update({ where: { id: a.id }, data: { mark: found } });
  return found;
}

/** A4 "네, 고쳐 주세요": counts as one of the two redos (DEC-007 4) and starts the fix on the RTX 5090. */
export async function confirmSceneFix(token: string, assetId: string) {
  const { project } = await ctx(token, "collecting_assets");
  const a = await pictureToFix(project.id, assetId);
  if (!a.editPrompt || !a.mark) throw new Error("고칠 곳과 말씀을 먼저 알려 주세요.");
  await db.sceneAsset.update({ where: { id: a.id }, data: { status: "redo" } });
  await logEvent(project.id, "asset_fix", { sceneId: a.sceneId, plan: a.editPlan });
  if (await queueFix(a.id)) after(() => runAiJobs(project.id));
  refresh();
}

/** A6 "전 그림이 나아요": back to the picture before the fix (the fix still counts). */
export async function keepBeforeFix(token: string, assetId: string) {
  const { project } = await ctx(token, "collecting_assets");
  const a = await db.sceneAsset.findFirst({ where: { id: assetId, status: "review", scene: { scenario: { projectId: project.id } } } });
  if (!a?.parentAssetId) throw new Error("이미 답하신 그림이에요. 화면을 새로 열어 주세요.");
  await db.sceneAsset.update({ where: { id: a.id }, data: { status: "rejected" } });
  // The parent row stays "redo" (it counts the request); a copy of it becomes the scene's picture.
  const parent = await db.sceneAsset.findUniqueOrThrow({ where: { id: a.parentAssetId } });
  await db.sceneAsset.create({
    data: { sceneId: parent.sceneId, kind: "visual", source: parent.source, filePath: parent.filePath, mime: parent.mime, originalName: parent.originalName, tool: parent.tool, status: "ok", note: "전 그림이 나아요" },
  });
  await logEvent(project.id, "asset_fix_undo", { sceneId: a.sceneId });
  await maybeReady(project.id);
  refresh();
}

export async function videoComment(token: string, words: string) {
  await ctx(token, "video_customer_review");
  const f = new FormData();
  f.set("text", words);
  const { commentVideo } = await import("./actions");
  await commentVideo(token, f);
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
