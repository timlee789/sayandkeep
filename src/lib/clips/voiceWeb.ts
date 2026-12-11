import Anthropic from "@anthropic-ai/sdk";
import { db } from "../db";
import { claudeModel } from "../ai";
import { logClaude } from "../cost";
import { saveFile } from "../storage";
import { readSecOf, voiceRoomSec, type Plan } from "./common";

/**
 * The voice parts the web side needs (pages, server actions, API routes). Kept apart from voice.ts, which brings in
 * the worker's ffmpeg and working-folder code: importing that into a Vercel function makes the build trace the
 * whole project into it.
 */
export const roomOf = (c: Plan["chapters"][number]) => Math.max(3, voiceRoomSec(c));
export const targetChars = (sec: number) => Math.max(12, Math.round(sec * 0.8 * 4.5));

/** 길 B: what the customer said while the chapter played → fitted to the room, their own words first. */
export async function tidySpoken(projectId: string, chapterIndex: number, spoken: string) {
  const row = await db.editPlan.findFirstOrThrow({ where: { projectId, status: "approved" }, orderBy: { version: "desc" } });
  const plan = row.json as Plan;
  const c = plan.chapters[chapterIndex];
  if (!c) throw new Error("no chapter");
  const max = targetChars(roomOf(c));
  const flat = spoken.replace(/\s/g, "");
  if (flat.length <= max) return spoken.trim();
  const res = await new Anthropic().messages.create({
    model: claudeModel(),
    max_tokens: 1000,
    system: "고객이 영상을 보며 한 말을 영상 내레이션으로 줄입니다. 고객의 말과 말투를 그대로 두고, 덜 중요한 말만 빼서 정해진 글자 수(공백 빼고) 안에 맞춥니다. 새 내용을 더하지 않습니다. 줄인 글만 답합니다.",
    messages: [{ role: "user", content: `글자 수: ${max}자 이내\n고객이 한 말: ${spoken}` }],
  });
  await logClaude(projectId, "clips_voice_tidy", res);
  return res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim() || spoken.trim();
}

/** Chapters with a voice on that still need a recording / narration. */
export async function voicesMissing(projectId: string, plan: Plan) {
  const reads = await db.scriptRead.findMany({ where: { projectId, status: "ok" }, select: { no: true } });
  const have = new Set(reads.map((r) => r.no));
  return plan.chapters.map((c, i) => ({ i, c })).filter(({ c, i }) => c.voice?.on && c.voice.text.trim() && !have.has(i + 1));
}

/** For the admin: Tim's narration file for one chapter (성우 without the API). */
export async function saveNarration(projectId: string, chapterNo: number, text: string, data: Buffer, mime: string) {
  await db.scriptRead.updateMany({ where: { projectId, no: chapterNo, status: "ok" }, data: { status: "replaced" } });
  const audioPath = await saveFile(projectId, mime, data);
  return db.scriptRead.create({ data: { projectId, no: chapterNo, text, audioPath, audioMime: mime } });
}

export const fits = (text: string, roomSec: number) => readSecOf(text) <= roomSec * 1.3;
