import { stopIfErased } from "./erased";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { Resvg } from "@resvg/resvg-js";
import { z } from "zod";
import { db } from "./db";
import { claudeModel, describeError, hasClaudeCredentials } from "./ai";
import { loadFile, saveFile } from "./storage";
import { logEvent } from "./flow";
import type { Plan } from "./clips/common";

/**
 * v9 ④ YouTube 올리기 준비 (design v4 §4, DEC-012 5절 4·5):
 * three titles and a description from the confirmed text, three thumbnails
 * (scene pictures + title letters, drawn by the site, no cost).
 * Tim 2026-12-16: made only for the videos a customer asks for on 내 영상 (requestPack → makeYoutubePack);
 * a finished video is handed over without them (finishVideo).
 */

const FONT = process.env.CAPTION_FONT || "/System/Library/Fonts/AppleSDGothicNeo.ttc";
const FONT_FAMILY = process.env.CAPTION_FONT_FAMILY || "Apple SD Gothic Neo";
const W = 1280;
const H = 720;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const PackSchema = z.object({ titles: z.array(z.string()), description: z.string() });

// Tim 2026-12-13: no family link at the end of the description any more (the family-link feature is gone)
async function titlesAndDescription(projectId: string, topic: string, text: string) {
  return titlesAndDescriptionOnly(projectId, topic, text);
}

async function titlesAndDescriptionOnly(projectId: string, topic: string, text: string) {
  const fallback = { titles: [topic, `${topic} — 제 이야기`, `들려주고 싶은 이야기: ${topic}`], description: text.slice(0, 200) };
  if (!hasClaudeCredentials()) return fallback;
  const key = `youtube:${Date.now()}`;
  try {
    const res = await new Anthropic().beta.messages
      .stream({
        model: claudeModel(),
        max_tokens: 4000,
        thinking: { type: "adaptive" },
        output_config: { effort: "low", format: betaZodOutputFormat(PackSchema) },
        system: `어르신이 자기 이야기로 만든 3분짜리 YouTube 영상의 제목과 설명을 만듭니다.
- titles: 제목 후보 3개. 30자 안쪽. 글에 있는 말로, 고객의 말투를 따릅니다. 과장하거나 낚는 제목, 물음표 남발, 이모지는 쓰지 않습니다.
- description: 3~5줄. 글의 요약 2~3줄 + "SayAndKeep에서 만들었습니다." 글에 없는 사실을 보태지 않습니다.`,
        messages: [{ role: "user", content: `주제: ${topic}\n\n글:\n${text}` }],
      })
      .finalMessage();
    const out = res.parsed_output;
    await db.job.create({
      data: { projectId, type: "youtube", key, status: out ? "done" : "fallback", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
    });
    if (!out?.titles.length) return fallback;
    return { titles: [...out.titles, ...fallback.titles].slice(0, 3), description: out.description || fallback.description };
  } catch (error) {
    await db.job.create({ data: { projectId, type: "youtube", key, status: "failed", model: claudeModel(), error: describeError(error) } });
    return fallback;
  }
}

function wrap(text: string, n: number) {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if ((line + " " + w).trim().length > n && line) {
      out.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out.slice(0, 3);
}

/** A thumbnail: the picture filling the frame, a dark band, the title in big letters. */
export function thumbnail(image: { data: Buffer; mime: string } | null, title: string) {
  const lines = wrap(title, 12);
  const size = 92;
  const top = H - 70 - lines.length * size * 1.2;
  const bg = image
    ? `<image href="data:${image.mime};base64,${image.data.toString("base64")}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`
    : `<rect width="${W}" height="${H}" fill="#115e59"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${bg}
<rect x="0" y="${top - 40}" width="${W}" height="${H - top + 40}" fill="#000" opacity="0.55"/>
${lines.map((l, i) => `<text x="60" y="${top + 30 + i * size * 1.2}" font-size="${size}" font-weight="800" fill="#fff" font-family="${FONT_FAMILY}">${esc(l)}</text>`).join("")}
</svg>`;
  return new Resvg(svg, { font: { fontFiles: [FONT], loadSystemFonts: false, defaultFontFamily: FONT_FAMILY } }).render().asPng();
}

/** The words and the pictures there are to make a pack from: a story's approved text and scenes, or an edited video's plan. */
async function material(projectId: string) {
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const draft = await db.draft.findFirst({ where: { projectId, status: "approved" }, orderBy: { version: "desc" }, include: { paragraphs: { orderBy: { order: "asc" } } } });
  const edit = draft ? null : await db.editPlan.findFirst({ where: { projectId, status: { not: "replaced" } }, orderBy: { version: "desc" }, select: { json: true, thumbs: true } });
  const plan = edit?.json as Plan | undefined;
  const text = draft
    ? draft.paragraphs.map((p) => p.text).join("\n")
    : (plan?.chapters ?? []).map((c) => [c.label, c.voice?.on ? c.voice.text : ""].filter(Boolean).join(": ")).join("\n");
  const topic = project.topic || draft?.title || plan?.title || "내 영상";
  // Scene pictures (images only) in scene order, spread over the video.
  const assets = await db.sceneAsset.findMany({
    where: { kind: "visual", status: "ok", mime: { startsWith: "image/" }, scene: { scenario: { projectId, status: "approved" } } },
    include: { scene: true },
  });
  assets.sort((a, b) => a.scene.order - b.scene.order);
  const shots = Array.isArray(edit?.thumbs) ? (edit.thumbs as { key?: string }[]).flatMap((t) => (t.key ? [{ filePath: t.key, mime: "image/jpeg" }] : [])) : [];
  const all = assets.length ? assets.map(({ filePath, mime }) => ({ filePath, mime })) : shots;
  const pictures = all.length <= 3 ? all : [all[0], all[Math.floor(all.length / 2)], all[all.length - 1]];
  return { project, text, topic, pictures };
}

async function drawThumb(projectId: string, m: Awaited<ReturnType<typeof material>>, i: number) {
  const a = m.pictures[i % Math.max(m.pictures.length, 1)];
  let image: { data: Buffer; mime: string } | null = null;
  if (a && /image\/(png|jpeg)/.test(a.mime)) {
    try {
      image = { data: await loadFile(a.filePath), mime: a.mime };
    } catch {
      image = null;
    }
  }
  return saveFile(projectId, "image/png", Buffer.from(thumbnail(image, m.topic)));
}

/**
 * The pack a customer can use. A finished video has a row with one picture and no words yet (its picture on 내 영상):
 * Tim 2026-12-16, the YouTube words are only made for the videos a customer asks for.
 */
export const packReady = (pack: { titles: unknown } | null) => Array.isArray(pack?.titles) && pack.titles.length > 0;

/** Make (or remake) the pack. Background. The three thumbnails differ by picture; the letters are the topic. */
export async function makeYoutubePack(projectId: string) {
  const m = await material(projectId);
  const old = await db.youtubePack.findUnique({ where: { projectId }, select: { thumbs: true } });
  const { titles, description } = await titlesAndDescription(projectId, m.topic, m.text);
  const thumbs = Array.isArray(old?.thumbs) ? (old.thumbs as string[]).slice(0, 3) : [];
  const drawn: string[] = [];
  while (thumbs.length < 3) {
    const t = await drawThumb(projectId, m, thumbs.length);
    thumbs.push(t);
    drawn.push(t);
  }
  await stopIfErased(projectId, drawn);
  const data = { titles, description, thumbs, title: titles[0], thumb: 0 };
  await db.youtubePack.upsert({ where: { projectId }, update: { ...data, approvedAt: null }, create: { projectId, ...data } });
  await logEvent(projectId, "youtube_pack_ready");
}

/** How long a pack may take; after that the customer may ask again. */
const PACK_MS = 3 * 60_000;
export async function packBeingMade(projectId: string) {
  return (await db.event.count({ where: { projectId, type: "youtube_requested", createdAt: { gt: new Date(Date.now() - PACK_MS) } } })) > 0;
}
/** [YouTube 자료 받기] on 내 영상. True: the caller makes it now (makeYoutubePack). False: it is there, under way, or the video is not finished. */
export async function requestPack(projectId: string) {
  const p = await db.project.findUnique({ where: { id: projectId }, select: { status: true, youtube: { select: { titles: true } } } });
  if (!p || !FINISHED.includes(p.status) || packReady(p.youtube) || (await packBeingMade(projectId))) return false;
  await logEvent(projectId, "youtube_requested");
  return true;
}
export const FINISHED = ["delivered", "done"];

/**
 * The customer said yes to the video (or 7 days went by): hand it over. Tim 2026-12-16: without the YouTube words;
 * only one picture is drawn, for 내 영상 and the player. A story from before v4 still chooses its YouTube words here.
 */
export async function finishVideo(projectId: string) {
  try {
    const project = await db.project.findUniqueOrThrow({ where: { id: projectId } });
    if (project.making === "v4" && project.picturesOkAt) {
      if (!(await db.youtubePack.count({ where: { projectId } }))) {
        const poster = await drawThumb(projectId, await material(projectId), 0);
        await stopIfErased(projectId, [poster]);
        await db.youtubePack.create({ data: { projectId, titles: [], description: "", thumbs: [poster] } });
      }
      await db.project.update({ where: { id: projectId, erasedAt: null }, data: { status: "delivered" } });
      await logEvent(projectId, "video_finished");
      const { addText } = await import("./texts");
      await addText(projectId, "video_ready");
      // The photo was only for drawing the main character; the pictures are final now.
      // Tim 2026-12-05: the ② background photos too.
      const { deleteCustomerPhotos } = await import("./photoGone");
      await deleteCustomerPhotos(projectId, "video_approved");
      return;
    }
    await makeYoutubePack(projectId);
    await db.project.update({ where: { id: projectId, erasedAt: null }, data: { status: "youtube_review" } });
  } catch (error) {
    await db.project.update({ where: { id: projectId, erasedAt: null }, data: { status: "youtube_failed" } });
    await logEvent(projectId, "youtube_pack_failed", { error: describeError(error) });
  }
}
