import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";
import { db } from "./db";
import { claudeModel, hasClaudeCredentials } from "./ai";
import { loadFile } from "./storage";
import { WORK, archiveRun, readResult, relayAlive, requestName, sendRequest } from "./relay";
import { onVercel } from "./where";
import { logClaude } from "./cost";

/**
 * Feature A (설계 v2 2절, DEC-031): the customer circles a part of an AI picture and says
 * what to change. Claude turns circle + words into one plain line ("이렇게 고칠게요") and an
 * English instruction; Qwen Image Edit 2511 (fast 4-step LoRA, original size) changes the
 * picture on the RTX 5090; the server pastes back only what really changed near the circle
 * ("똑똑한 붙여 넣기", T10), so the rest of the picture stays exactly as it was.
 */

export type Mark = { cx: number; cy: number; rx: number; ry: number; tap?: boolean };
export type FixPlan = {
  match: boolean;
  plan: string; // Korean, one line for the customer
  prompt: string; // English, for Qwen Image Edit
  scope: "normal" | "wide";
  question?: string; // A4-2 when the words and the circle do not match
  found?: Mark | null; // where Claude thinks the customer meant
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Keep a mark inside the picture and not too small (a shaky finger draws tiny or huge loops). */
export function cleanMark(m: Partial<Mark> | null | undefined): Mark | null {
  if (!m || ![m.cx, m.cy, m.rx, m.ry].every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  return { cx: clamp(m.cx!, 0, 1), cy: clamp(m.cy!, 0, 1), rx: clamp(m.rx!, 0.04, 0.6), ry: clamp(m.ry!, 0.04, 0.6), ...(m.tap ? { tap: true } : {}) };
}

/** Words for where the circle is, so the instruction can say it too (T10: Qwen finds places from words). */
export function whereWords(m: Mark) {
  const h = m.cx < 0.36 ? "left" : m.cx > 0.64 ? "right" : "center";
  const v = m.cy < 0.36 ? "top" : m.cy > 0.64 ? "bottom" : "middle";
  return v === "middle" && h === "center" ? "in the center" : `in the ${v === "middle" ? "" : v + " "}${h === "center" ? "center" : h + " side"}`.replace("  ", " ");
}

/** The picture with the customer's circle drawn on it (yellow), and Claude's guess (teal, dashed). */
export async function drawMarks(image: Buffer, mark: Mark | null, found?: Mark | null) {
  const meta = await sharp(image).metadata();
  const W = meta.width ?? 1024;
  const H = meta.height ?? 576;
  const sw = Math.max(4, Math.round(W / 120));
  const e = (m: Mark, extra: string) => `<ellipse cx="${m.cx * W}" cy="${m.cy * H}" rx="${m.rx * W}" ry="${m.ry * H}" fill="none" stroke-width="${sw}" ${extra}/>`;
  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${mark ? e(mark, 'stroke="#facc15"') : ""}${found ? e(found, `stroke="#0d9488" stroke-dasharray="${sw * 3} ${sw * 2}"`) : ""}</svg>`;
  return sharp(image).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
}

const SYSTEM = `You help older Korean customers fix one part of an illustration for their life-story video.
You get the picture with a YELLOW circle the customer drew, and the customer's words (Korean, spoken, may be loose).
Answer with JSON only, no other text:
{"match": true|false, "plan": "...", "prompt": "...", "scope": "normal"|"wide", "question": "...", "found": {"cx":0..1,"cy":0..1,"rx":0..1,"ry":0..1} | null}
- match: false only when the words clearly talk about something that is NOT inside or touching the yellow circle (for example they name a tree but there is no tree in the circle). Rough circles that cut through the thing still match.
- plan: ONE short, warm, plain Korean sentence saying what will be changed, ending with "~할게요." Example: "동그라미 친 곳의 남자를 지우고, 그 자리는 문으로 채울게요." Never use technical words.
- prompt: an English instruction for an image-editing model. Say what to change and WHERE in words (left/right/top/bottom, which object), then "Keep everything else in the picture exactly the same: the other people, objects, colors, light and the painterly style." Add "Do not add any text or letters." Do not make faces of people recognizable; keep any new person turned away or small.
- scope: "wide" when something big is added or removed (bigger than the circle), else "normal".
- When match is false: question = one short Korean question asking if they meant the thing you can see elsewhere ("동그라미 안에는 감나무가 없어요. 왼쪽 감나무를 말씀하신 건가요?"); found = an ellipse around that thing (centre and radii as fractions of the picture width/height), or null if you cannot find it; plan and prompt describe the fix for the found place. When match is true: question "" and found null.`;

/** A4: circle + words → one plain line and an English instruction (Claude looks at the circled picture). */
export async function planFix(image: Buffer, mark: Mark, words: string, projectId?: string): Promise<FixPlan> {
  const fallback: FixPlan = {
    match: true,
    plan: `동그라미 친 곳을 말씀대로 고칠게요: “${words}”`,
    prompt: `Change only the area ${whereWords(mark)} of the picture: ${words}. Keep everything else in the picture exactly the same: the other people, objects, colors, light and the painterly style. Do not add any text or letters.`,
    scope: "normal",
  };
  if (!hasClaudeCredentials()) return fallback;
  try {
    const marked = await drawMarks(await sharp(image).resize({ width: 1024, withoutEnlargement: true }).png().toBuffer(), mark);
    const res = await new Anthropic().messages.create({
      model: claudeModel(),
      max_tokens: 1200,
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/png", data: marked.toString("base64") } },
            { type: "text", text: `<customer_words>\n${words}\n</customer_words>\nThe yellow circle is ${whereWords(mark)}.` },
          ],
        },
      ],
    });
    await logClaude(projectId, "fix_plan", res);
    const raw = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const j = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    const plan: FixPlan = {
      match: j.match !== false,
      plan: String(j.plan || fallback.plan).slice(0, 300),
      prompt: String(j.prompt || fallback.prompt).slice(0, 2000),
      scope: j.scope === "wide" ? "wide" : "normal",
    };
    if (!plan.match) {
      plan.question = String(j.question || "동그라미 친 곳과 말씀이 잘 맞지 않아요. 다시 표시해 주시겠어요?").slice(0, 300);
      plan.found = cleanMark(j.found);
    }
    return plan;
  } catch {
    return fallback;
  }
}

// --- smart paste-back (T10 analyze_t10.mjs) -------------------------------------------------

function boxBlur(a: Float32Array, W: number, H: number, r: number) {
  const tmp = new Float32Array(W * H);
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += a[y * W + clamp(x, 0, W - 1)];
    for (let x = 0; x < W; x++) {
      tmp[y * W + x] = s / (2 * r + 1);
      s += a[y * W + Math.min(W - 1, x + r + 1)] - a[y * W + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < W; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[clamp(y, 0, H - 1) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = s / (2 * r + 1);
      s += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
    }
  }
  return out;
}

/**
 * Paste onto the original: everything inside the circle + the pixels Qwen really changed
 * within 2× the circle (3× for "wide"), fading out at the edge. Far-away drift is thrown away.
 * Also measures how much Qwen changed outside the circle (T10 E6: >10% means words and circle
 * probably did not match).
 */
export async function smartPaste(original: Buffer, edited: Buffer, mark: Mark, scope: "normal" | "wide" = "normal") {
  const meta = await sharp(original).metadata();
  const W = meta.width!;
  const H = meta.height!;
  const N = W * H;
  const b = await sharp(original).removeAlpha().raw().toBuffer();
  const e = await sharp(edited).resize(W, H, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const zoneMax = scope === "wide" ? 3 : 2;
  const ell = (i: number) => Math.hypot(((i % W) / W - mark.cx) / mark.rx, (Math.floor(i / W) / H - mark.cy) / mark.ry);
  const changed = new Float32Array(N);
  let outN = 0;
  let outSum = 0;
  let outBig = 0;
  for (let i = 0; i < N; i++) {
    const d = (Math.abs(b[i * 3] - e[i * 3]) + Math.abs(b[i * 3 + 1] - e[i * 3 + 1]) + Math.abs(b[i * 3 + 2] - e[i * 3 + 2])) / 3;
    changed[i] = d > 24 ? 255 : 0;
    if (ell(i) > 1.25) {
      outN++;
      outSum += d;
      if (d > 30) outBig++;
    }
  }
  const grown = boxBlur(changed, W, H, Math.round(W * 0.012)).map((v) => (v > 20 ? 255 : 0));
  const soft = boxBlur(grown, W, H, Math.round(W * 0.008));
  const rgba = Buffer.alloc(N * 4);
  for (let i = 0; i < N; i++) {
    const k = ell(i);
    const zone = clamp((zoneMax - k) / (zoneMax * 0.2), 0, 1);
    const a = Math.max(k <= 1 ? 1 : 0, (soft[i] / 255) * zone);
    rgba[i * 4] = e[i * 3];
    rgba[i * 4 + 1] = e[i * 3 + 1];
    rgba[i * 4 + 2] = e[i * 3 + 2];
    rgba[i * 4 + 3] = Math.round(a * 255);
  }
  const png = await sharp(original).removeAlpha().composite([{ input: rgba, raw: { width: W, height: H, channels: 4 } }]).png().toBuffer();
  return { png, outsidePct: outN ? +((100 * outBig) / outN).toFixed(2) : 0, outsideMean: outN ? +(outSum / outN).toFixed(2) : 0 };
}

// --- queue ----------------------------------------------------------------------------------

const ACTIVE = ["wake", "ready", "start", "t2i", "copy", "i2v", "copy_up", "upscale", "edit", "import"];

/**
 * After "네, 고쳐 주세요": put the original picture where the Windows PC can read it
 * (Work drive, the project's _ai_runs folder) and queue an edit job.
 */
export async function queueFix(assetId: string) {
  const asset = await db.sceneAsset.findUniqueOrThrow({ where: { id: assetId }, include: { scene: { include: { scenario: { include: { project: true } } } } } });
  const project = asset.scene.scenario.project;
  const mark = cleanMark(asset.mark as Partial<Mark>);
  if (!mark || !asset.editPrompt) throw new Error("고칠 곳과 말씀이 없어요.");
  if (project.aiProvider !== "comfyui") return null; // Atlas: Tim does it there
  const tag = `${project.code}-S${String(asset.scene.order + 1).padStart(2, "0")}`;
  const rel = path.join("10_Projects", "5_SayAndKeep", "_ai_runs", project.code, "edit_inputs", `${tag}-${Date.now()}.png`);
  const abs = path.join(WORK(), rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, await sharp(await loadFile(asset.filePath)).png().toBuffer(), { flag: "wx" });
  await db.aiJob.updateMany({ where: { sceneId: asset.sceneId, step: { in: ACTIVE } }, data: { step: "failed", error: "새 요청으로 바뀜" } });
  return db.aiJob.create({
    data: {
      projectId: project.id,
      sceneId: asset.sceneId,
      provider: "comfyui",
      kind: "edit",
      step: "wake",
      prompt: asset.editPrompt,
      seed: Math.floor(Math.random() * 2 ** 31),
      edit: { sourceAssetId: asset.id, inputPath: rel, mark, scope: asset.editScope === "wide" ? "wide" : "normal" },
    },
  });
}

/** Is a fix being made for this scene right now? (A5) */
export async function fixRunning(sceneIds: string[]) {
  if (!sceneIds.length) return [];
  // a circle fix (kind "edit"), or a scene queued again for a customer's fix (edit.fix): redrawn from words, a
  // Pixabay background changed — also when it fell back to ComfyUI. Not the first pictures of the story.
  const all = await db.aiJob.findMany({ where: { sceneId: { in: sceneIds }, step: { in: ACTIVE } }, select: { sceneId: true, createdAt: true, kind: true, edit: true } });
  const jobs = all.filter((j) => j.kind === "edit" || Boolean((j.edit as { fix?: unknown } | null)?.fix));
  // "slow": past the 30 seconds the screen promises (PC waking up, ComfyUI starting)
  return jobs.map((j) => ({ sceneId: j.sceneId, slow: Date.now() - j.createdAt.getTime() > 30000 }));
}

// --- wake the PC early (A2) ------------------------------------------------------------------

const warmedAt = new Map<string, number>();

/**
 * The customer tapped "고칠 곳이 있어요": wake the RTX 5090 now, while they circle and talk
 * (usually 30–60 s), so the fix itself starts on a running PC. Test 2026-12-03: a fix on a
 * sleeping PC took 132 s, on a running one 15 s. At most once every 5 minutes per project;
 * the result is read and archived in the background, nothing waits on it.
 */
export async function warmUpPc(project: { id: string; code: string; aiProvider: string | null }) {
  if (project.aiProvider !== "comfyui") return;
  const last = warmedAt.get(project.id) ?? 0;
  if (Date.now() - last < 5 * 60 * 1000) return;
  if (onVercel()) {
    // The relay is on the Mac: leave a note for the worker, which wakes the PC.
    warmedAt.set(project.id, Date.now());
    await db.event.create({ data: { projectId: project.id, type: "pc_warm_wanted" } });
    return;
  }
  if (!(await relayAlive())) return;
  warmedAt.set(project.id, Date.now());
  const name = requestName(`${project.code}-warm`);
  await sendRequest(name, { action: "wake", wait: true, timeout: 300 });
  const tidy = async () => {
    for (let i = 0; i < 70; i++) {
      if (await readResult(name)) break;
      await new Promise((r) => setTimeout(r, 5000));
    }
    await archiveRun(project.code, name);
  };
  try {
    const { after } = await import("next/server");
    after(tidy);
  } catch {
    void tidy();
  }
}
