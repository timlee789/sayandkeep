import { ownVoicePossible, readerOf } from "./reader";
import { voiceOf } from "./voices";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import sharp from "sharp";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { loadFile } from "./storage";
import { logEvent } from "./flow";

/**
 * Design v4 (DEC-033~037): every scene is a picture in the style the customer picks
 * (watercolor or animation), the main character is drawn from a character card the AI
 * writes from one photo (or the customer's words), and after the final confirm (A7)
 * the customer is asked nothing more until the finished video.
 *
 * Wording and prompts come from the vault specs: VI-A 수채그림책 v1, VI-B 애니메이션 v1,
 * COPY-주인공닮음-기대안내 v2. Tests: HS1, HS2, HS4, T17, T17c, T17d.
 */

export type LookKey = "watercolor" | "anime";
export const LOOK_KEYS: LookKey[] = ["watercolor", "anime"];

type Look = {
  label: string; // what the customer sees
  says: string; // one line under the samples
  person: string; // style sentence for scenes with people (Krea2 t2i)
  place: string; // style sentence for scenes without people ("No people" makes people — HS1)
  motion: string; // put in front of every LTX prompt
  keep: string; // face-fix: "Keep his body, clothes, pose, the background, the light and {keep} exactly the same{keepMore}."
  keepMore: string;
  /** Rules v1.2 (T51 E1, T52 F1): a night, dawn or dusk scene — the paint sentence takes the place of the fixed colors. */
  darken: (style: string, paint: string) => string;
};

/** The fixed colors in the watercolor sentence keep every scene bright (T51); a dark scene swaps them for its paint sentence. */
const A_PALETTE = "generous white space, muted palette of warm ochre, sage green, dusty blue and soft rose.";
const darkWatercolor = (style: string, paint: string) =>
  style.replace(A_PALETTE, `${paint} Dark watercolor paper, little white space.`).replace(" Gentle natural light.", "");
/** Animation (T52 F1): no cinematic lighting, low-key grading, the paint sentence right after the style sentence. */
const darkAnime = (style: string, paint: string) =>
  `${style.replace(" and cinematic lighting", "").replace("warm nostalgic color grading", "low-key color grading")} ${paint}`;

const A_PERSON =
  "Hand-painted watercolor illustration in the style of a premium literary picture book. Loose transparent watercolor washes with soft blooms and visible cold-press paper texture, delicate thin warm-brown ink outlines, generous white space, muted palette of warm ochre, sage green, dusty blue and soft rose. Gentle natural light. Simple, slightly stylized human figures with small features.";
const B_PERSON =
  "Hand-painted 2D animated feature film still. Lush painterly gouache background with rich natural detail and cinematic lighting, atmospheric depth, clean simple cel-shaded characters with fine dark outlines and soft flat shading, warm nostalgic color grading, carefully composed like a frame from a theatrical animation.";

export const LOOKS: Record<LookKey, Look> = {
  watercolor: {
    label: "수채화 방식",
    says: "부드럽고 단순하게 그려요",
    person: A_PERSON,
    place: A_PERSON.replace(" Simple, slightly stylized human figures with small features.", ""),
    motion:
      "This is a moving hand-painted watercolor illustration, not a photograph: keep the loose watercolor washes, the paper texture, the thin brown ink outlines and the soft muted colors exactly the same in every frame. Only small, slow, gentle movement.",
    keep: "the hand-painted watercolor picture-book style of image 1",
    keepMore: ": loose watercolor washes, paper texture, thin warm-brown ink outlines",
    darken: darkWatercolor,
  },
  anime: {
    label: "애니메이션 방식",
    says: "조금 더 자세하게 그려요",
    person: B_PERSON,
    place: B_PERSON.replace(", clean simple cel-shaded characters with fine dark outlines and soft flat shading", ", clean fine dark outlines and soft flat shading"),
    motion:
      "This is a moving hand-painted 2D animated film scene, not a photograph and not 3D: keep the painterly gouache background, the clean cel-shaded character with fine dark outlines and flat soft shading, and the warm colors exactly the same in every frame. Only small, slow, gentle movement.",
    keep: "the hand-painted 2D animated film style of image 1",
    keepMore: "",
    darken: darkAnime,
  },
};

export const isLook = (v: unknown): v is LookKey => typeof v === "string" && (LOOK_KEYS as string[]).includes(v);
export const lookOf = (p: { look: string | null }) => LOOKS[isLook(p.look) ? p.look : "watercolor"];

/** The end of every picture prompt (VI-A 3절 4). */
export const NO_TEXT = "No text, no letters, no signs, no captions, no watermark anywhere in the picture.";
/** Qwen Edit has a negative prompt; Krea2 does not. */
export const EDIT_NEG = "text, letters, words, writing, signs, labels, logos, captions, watermark, photorealistic, photo";
/** Where the main character goes in the scene prompts Claude writes (code puts the card there). */
export const MAIN = "{MAIN}";

/** Statuses where the customer chooses the look (A4s · A5 · A7). */
export const LOOK_STATUSES = ["look_style", "look_photo", "look_confirm"];
/** After the lock: we make the video, the customer only waits (no screens of their own until C1). */
export const MAKING_STATUSES = [
  "scenario_generating",
  "scenario_tim_review",
  "scenario_failed",
  "scenario_approved",
  "scene_preparing",
  "voice_cutting",
  "collecting_assets",
  "pictures_tim_review", // Tim 2026-12-12: Tim looks at the pictures first
  "assets_ready",
  "video_rendering",
  "video_failed",
  "video_tim_review",
  "video_comment",
  "youtube_preparing",
  "youtube_failed",
];

export type CharacterMeta = { age: number | null; gender: "man" | "woman"; hair: string };

/**
 * One scene's picture prompt: style sentence + Claude's scene sentence with the card in it + no text.
 * Rules v1.2 (02_기획 RULES-장면그림-이야기일관성규칙-v1.2): `paint` (night, dawn, dusk) replaces the style's fixed colors;
 * `anchor` (the place's 2-3 markers from the story bible) goes at the end. Without them the prompt is as before.
 */
export function scenePrompt(
  project: { look: string | null; character: string | null },
  text: string,
  people: number,
  opts: { paint?: string | null; anchor?: string | null } = {},
) {
  const look = lookOf(project);
  const hasMain = text.includes(MAIN);
  const card = project.character?.trim() || "an older Korean person in plain everyday clothes";
  const body = text.replaceAll(MAIN, card).trim().replace(/\s*No text[^.]*\.\s*$/i, "");
  const one = hasMain && people === 1 && !/only one person/i.test(body) ? " Only one person in the picture." : "";
  const plain = people > 0 || hasMain ? look.person : look.place;
  const paint = opts.paint?.trim();
  const style = paint ? look.darken(plain, /[.!]$/.test(paint) ? paint : `${paint}.`) : plain;
  const anchor = opts.anchor?.trim().replace(/\.$/, "");
  const where = anchor ? ` In the background: ${anchor}.` : "";
  return `${style} ${body}${where}${one} ${NO_TEXT}`;
}

/** The face-fix instruction (T17c · T17d): only face and hair change, toward the photo. Fast mode only. */
export function faceFixPrompt(project: { look: string | null; characterMeta: unknown }) {
  const look = lookOf(project);
  const m = (project.characterMeta as CharacterMeta | null) ?? { age: null, gender: "man", hair: "" };
  const g = m.gender === "woman" ? "woman" : "man";
  const [him, his] = g === "woman" ? ["her", "her"] : ["him", "his"];
  const hair = m.hair?.trim() ? `${m.hair.trim()}, ` : "";
  const age = m.age ? `about ${m.age} years old, ` : "";
  return `Change only the face and hair of the ${g} in image 1 so that they look like the ${g} in image 2 (image 2 is a real photo of ${him}): the same face shape, eyes, eyelids, eyebrows, nose, mouth, jaw and hairstyle, ${hair}${age}calm expression. Keep ${his} body, clothes, pose, the background, the light and ${look.keep} exactly the same${look.keepMore}. No text or letters anywhere.`;
}

// --- A5: the character card --------------------------------------------------------------

const CardSchema = z.object({
  card: z.string(),
  age: z.number().nullable(),
  gender: z.enum(["man", "woman"]),
  hair: z.string(),
});

const CARD_RULES = `Write ONE English line that an image model can use to draw this person as an illustrated character. Use this order:
age as a number ("a 62-year-old"), "Korean man/woman", "with a mature face" for 50+;
hair: color (with gray amount), straight/wavy, length, how it is combed, part, volume, hairline;
face shape, jaw, cheeks, visible age lines;
eyes and eyelids, eyebrows; nose; facial hair; glasses (only if worn);
build ("medium build, not heavy" style — avoid words that exaggerate weight);
clothing (color + pattern + type), plus trousers/skirt that fit it.
Rules: no names, no ethnicity beyond "Korean", no skin color words, no guesses about health or personality, no comparisons to famous people. Words like "cute", "chubby", "round face" only if clearly true. Write "straight hair, not curly" when the hair is straight. Under 90 words.
Also give: age (number, or null if you cannot tell), gender, and hair — a short phrase for the hair color only (e.g. "black hair with a few gray strands").`;

const ANIME_RULES = `This person will be drawn in a 2D animation style that tends to make people look heavy and old. So: start the line with "a slender, fit {age}-year-old Korean man/woman with a lean face and a defined jawline"; do not use "broad face", "square jaw", "full cheeks" or "jowls"; for age signs write only "light age lines".`;

/** Claude (vision) writes the card from the photo, or from the customer's words. Never throws. */
/** The teller's gender when we know it: their own answer, or the 성우 they picked (lib/voices.ts). Not from a photo. */
export function tellerGenderOf(p: { tellerGender: string | null; narrationVoice: string | null; voicePick: string | null }): "man" | "woman" | null {
  const g = p.tellerGender ?? (p.narrationVoice === "typecast" ? (voiceOf(p.voicePick)?.gender ?? null) : null);
  return g === "m" ? "man" : g === "f" ? "woman" : null;
}

export async function writeCharacter(projectId: string) {
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const key = `character:${projectId}:${Date.now()}`;
  if (!hasClaudeCredentials()) {
    await db.job.create({ data: { projectId, type: "character", key, status: "fallback", error: "no Claude key" } });
    return null;
  }
  // Tim 2026-12-06: 애니메이션 영상 (7-step picture video) is drawn without the customer's photo
  const noPhoto = project.steps7 && project.videoKind !== "talking";
  const photo = project.lookPhotoId && !noPhoto ? await db.showing.findFirst({ where: { id: project.lookPhotoId, projectId } }) : null;
  // no photo and no words: the story itself says who the person is (man or woman, about how old)
  const story =
    !photo && !project.lookWords?.trim()
      ? ((await db.draft.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } }))?.paragraphs
          .map((p) => p.text)
          .join("\n")
          .slice(0, 3000) ?? "")
      : "";
  // Tim 2026-12-11: the main person matches the voice — the customer said 남자/여자, or picked a male/female 성우
  const gender = tellerGenderOf(project);
  const sure = gender ? `\n\nThis customer is a ${gender}. This is certain: always write "Korean ${gender}" and give gender "${gender}", whatever the story seems to say.` : "";
  const rules = `${CARD_RULES}${project.look === "anime" ? `\n\n${ANIME_RULES}` : ""}${sure}`;
  type Block = { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: "image/jpeg"; data: string } };
  const content: Block[] = [];
  if (photo) {
    const jpg = await sharp(await loadFile(photo.filePath)).rotate().resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpg.toString("base64") } });
    content.push({ type: "text", text: `Look at this photo of our customer.\n\n${rules}` });
  } else if (story) {
    content.push({
      type: "text",
      text: `Our customer gave no photo and no description. Here is their life story (Korean, their own words):\n<story>\n${story}\n</story>\nUse it only to tell whether they are a man or a woman and about how old they are now; choose plain, ordinary details for an older Korean person for everything else and keep them simple.\n\n${rules}`,
    });
  } else {
    content.push({
      type: "text",
      text: `Our customer has no photo. This is how they describe themselves (Korean, their own words):\n<words>\n${project.lookWords ?? ""}\n</words>\nUse only what they said; for anything they did not say, choose plain, ordinary details for an older Korean person and keep them simple.\n\n${rules}`,
    });
  }
  try {
    const res = await new Anthropic().beta.messages.parse({
      model: claudeModel(),
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(CardSchema) },
      system: "You write character descriptions for SayAndKeep, a service that turns an older person's spoken life story into a short illustrated video. The person in the pictures is the customer.",
      messages: [{ role: "user", content }],
    });
    const out = res.parsed_output;
    await db.job.create({
      data: { projectId, type: "character", key, status: out ? "done" : "fallback", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
    });
    if (!out?.card.trim()) return null;
    const meta: CharacterMeta = { age: out.age ? Math.round(out.age) : null, gender: gender ?? out.gender, hair: out.hair.trim() };
    const n = await db.project.updateMany({ where: { id: projectId, erasedAt: null }, data: { character: out.card.trim().replace(/\s+/g, " ").slice(0, 1200), characterMeta: meta } });
    if (!n.count) return null; // erased meanwhile
    await logEvent(projectId, "character_written", { from: photo ? "photo" : story ? "story" : "words" });
    return out.card;
  } catch (error) {
    await db.job.create({ data: { projectId, type: "character", key, status: "failed", model: claudeModel(), error: describeError(error) } });
    return null;
  }
}

/**
 * A7 done and paid → lock the story and start making it (Tim 2026-12-04: payment comes right before this).
 * Only from the last check, after the likeness box was ticked. Returns false when it is not ready.
 */
export async function lockAndStart(projectId: string) {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const talking = p.videoKind === "talking"; // DEC-038 ②: no style; the photo is required; the customer's voice
  // Tim 2026-12-06: 애니메이션 영상 (7-step picture video) needs no photo or words
  const needsLook = talking ? !p.lookPhotoId : !p.steps7 && !p.lookPhotoId && !p.lookWords;
  if (p.status !== "look_confirm" || !p.likenessOkAt || !p.paidAt || (!talking && !p.look) || needsLook) return false;
  const moved = await db.project.updateMany({
    where: { id: projectId, status: "look_confirm" },
    data: { lockedAt: new Date(), stage: 6, status: "scenario_generating", narrationVoice: readerOf(p, await ownVoicePossible(p)) },
  });
  if (!moved.count) return false;
  await logEvent(projectId, "look_locked", { look: p.look, photo: Boolean(p.lookPhotoId), kind: p.videoKind });
  const { after } = await import("next/server");
  const { startScenario } = await import("./story");
  after(async () => {
    if (!(await db.project.findUniqueOrThrow({ where: { id: projectId } })).character) await writeCharacter(projectId);
    await startScenario(projectId);
  });
  return true;
}
