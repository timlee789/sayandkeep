import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import path from "node:path";
import { db } from "../db";
import { claudeModel } from "../ai";
import { logClaude } from "../cost";
import { localPath, saveFile } from "../storage";
import { voiceOf } from "../voices";
import { asAsk, moodName, type Plan } from "./common";
import { cleanSpeech, type Look } from "./look";
import { ff, probe, workDir } from "./media";
import type { ChapterVoice } from "./render";
import { roomOf, targetChars, voicesMissing } from "./voiceWeb";

export { fits, roomOf, saveNarration, targetChars, tidySpoken, voicesMissing } from "./voiceWeb";

/**
 * 8절 장마다 목소리 글 → 녹음.
 *   Only when the customer added a voice after seeing the music-only video (DEC-052).
 *   길 A (EDIT_RULES.aiVoiceDraft): Claude writes a DRAFT of 1–2 sentences per chapter, facts only from the customer's
 *        answers and words said on the spot (no head counts, names, relations or places of its own — C80 said "우리 넷").
 *        The customer edits and approves it before anything is recorded. Sized to the chapter's quiet seconds.
 *   길 B: the customer speaks while the chapter plays; the words are tidied to the room (own words first).
 *   성우: Typecast. With TYPECAST_API_KEY on the worker it is made at once; without, it is Tim's to-do (as ① today).
 */

const SYSTEM = `당신은 가족 영상에 들어갈 짧은 내레이션의 "초안"을 씁니다. 고객이 읽고 고친 뒤에만 영상에 들어갑니다. 영상은 이미 편집되어 있고, 장(chapter)마다 목소리를 넣을 조용한 자리가 있습니다.
원칙 (DEC-052 · RULES v1 4-5 — 사실을 지어내지 않는다):
- 장마다 1~2문장, 정해진 글자 수(공백 빼고) 안에서. 고객이 직접 읽을 수 있게 쉬운 말, "~했어요" 같은 편안한 말투.
- 사실은 "고객 답"에 있는 것과 "현장에서 한 말"에 있는 것만 씁니다. 사람 수("우리 넷" 등)·이름·관계·나이·장소 이름·사연·감정을 짐작해서 쓰지 않습니다. 고객 답에 없으면 "우리", "가족"처럼 숫자 없이 씁니다(혼자면 "저").
- 장소 이름은 고객 답의 "어디"에 있는 말만 씁니다. 장 제목에 있는 장소라도 고객 답에 없으면 쓰지 않습니다.
- 보이는 것을 하나하나 설명하지 말고, 장면의 느낌을 짧게. 모르면 짧게 쓰거나 빈 글("")로 둡니다.`;
const ScriptSchema = z.object({ chapters: z.array(z.object({ i: z.number().int(), text: z.string() })) });

async function chapterNotes(projectId: string, plan: Plan) {
  const clips = await db.clip.findMany({ where: { projectId }, select: { id: true, look: true } });
  const look = new Map(clips.map((c) => [c.id, (c.look ?? {}) as Look]));
  return plan.chapters.map((c, i) => {
    const seen = c.shots.map((s) => s.why || look.get(s.clip)?.summary || "").filter(Boolean).slice(0, 8);
    const said = c.shots
      .filter((s) => s.sound === "original")
      .flatMap((s) => cleanSpeech({ segments: look.get(s.clip)?.speech ?? [] }).filter((x) => x.end > s.in && x.start < s.out).map((x) => x.text))
      .slice(0, 6);
    return `## 장 ${i} · ${c.label} · 목소리 자리 약 ${Math.round(roomOf(c))}초 → ${targetChars(roomOf(c))}자 이내\n보이는 것: ${seen.join(" / ")}${said.length ? `\n현장에서 한 말: ${said.join(" / ")}` : ""}`;
  });
}

/** 길 A: every chapter's first text (kept on the approved plan; the customer edits it). */
export async function writeVoiceScript(projectId: string) {
  const row = await db.editPlan.findFirstOrThrow({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { project: true } });
  const plan = row.json as Plan;
  const ask = asAsk(row.project.clipAsk);
  const user = `고객 답: 어디 "${ask?.where ?? ""}", 누구와 "${[ask?.who, ask?.whoNote].filter(Boolean).join(" ")}", 느낌 "${moodName(ask?.mood)}"\n영상 제목: ${plan.title}\n\n${(await chapterNotes(projectId, plan)).join("\n\n")}`;
  const res = await new Anthropic().beta.messages
    .stream({
      model: claudeModel(),
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(ScriptSchema) },
      system: SYSTEM,
      messages: [{ role: "user", content: user }],
    })
    .finalMessage();
  await logClaude(projectId, "clips_voice_script", res);
  if (!res.parsed_output) throw new Error(`voice script ${res.stop_reason}`);
  plan.chapters.forEach((c, i) => {
    const t = res.parsed_output!.chapters.find((x) => x.i === i)?.text?.trim() ?? "";
    c.voice = { text: t, on: true }; // an empty draft is a box for the customer to fill
  });
  await db.editPlan.update({ where: { id: row.id }, data: { json: plan as object } });
  return plan;
}


/** The voice of each chapter that has one (for the final render): ScriptRead rows, ok. */
export async function chapterVoices(projectId: string, plan: Plan): Promise<Map<number, ChapterVoice>> {
  const out = new Map<number, ChapterVoice>();
  if (!plan.voice || plan.voice === "none") return out;
  const reads = await db.scriptRead.findMany({ where: { projectId, status: "ok" }, orderBy: { createdAt: "desc" } });
  const dir = await workDir(projectId, "voice");
  for (const [i, c] of plan.chapters.entries()) {
    if (!c.voice?.on || !c.voice.text.trim()) continue;
    const r = reads.find((x) => x.no === i + 1);
    if (!r) continue;
    // a clean wav: quiet ends cut, loudness even
    const wav = path.join(dir, `ch${i + 1}-${r.id}.wav`);
    await ff(["-i", await localPath(r.audioPath), "-af", "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.1,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.2,areverse,loudnorm=I=-16:TP=-2,aresample=48000", "-ac", "2", wav]);
    out.set(i, { file: wav, sec: (await probe(wav)).duration, text: c.voice.text });
  }
  return out;
}


/** 성우: Typecast through its API (only when the worker has TYPECAST_API_KEY). Returns false without a key. */
export async function typecastAll(projectId: string, voiceKey: string | null) {
  const key = process.env.TYPECAST_API_KEY;
  if (!key) return false;
  const v = voiceOf(voiceKey) ?? voiceOf("f05")!;
  const voiceId = v.typecast.split(" ").pop()!;
  const row = await db.editPlan.findFirstOrThrow({ where: { projectId, status: "approved" }, orderBy: { version: "desc" } });
  const plan = row.json as Plan;
  for (const { i, c } of await voicesMissing(projectId, plan)) {
    const res = await fetch("https://api.typecast.ai/v1/text-to-speech", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-KEY": key },
      body: JSON.stringify({ voice_id: voiceId, text: c.voice!.text, model: "ssfm-v30", language: "kor", prompt: { emotion_type: "preset", emotion_preset: "normal", emotion_intensity: 1 }, output: { audio_format: "mp3", target_lufs: -16 } }),
    });
    if (!res.ok) throw new Error(`typecast ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const audioPath = await saveFile(projectId, "audio/mpeg", buf);
    await db.scriptRead.create({ data: { projectId, no: i + 1, text: c.voice!.text, audioPath, audioMime: "audio/mpeg" } });
  }
  return true;
}


