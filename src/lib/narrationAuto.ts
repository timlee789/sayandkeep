import { db } from "./db";
import { saveFile } from "./storage";
import { addAsset, collectProgress, maybeReady } from "./collect";
import { typecastReady, typecastSpeak } from "./typecast";
import { voiceOf } from "./voices";

/**
 * Tim 2026-12-11: "처음 녹음은 자동이고, 어떤 이유로든 두 번째 녹음을 해야 하면 그때는 내가 승인."
 * v4 성우 내레이션 (the customer picked a Typecast voice, so the scenes wait for Tim):
 *   - first recording: once the pictures are approved, the Mac worker makes every missing scene with the
 *     Typecast API at once (autoNarrationTick) — one try per project (event "narration_auto").
 *   - any recording after that (a scene still missing after the try, a failed call, or a scene Tim wants
 *     read again): only when Tim presses the button on the admin page (makeNarrations by "tim").
 * Without TYPECAST_API_KEY on the worker nothing is tried and it stays Tim's to-do (Typecast by hand).
 */

export const AUTO_EVENTS = ["narration_auto", "narration_auto_failed"];

/** Has the one automatic try been made for this project? */
export async function autoNarrationTried(projectId: string) {
  return (await db.event.count({ where: { projectId, type: { in: AUTO_EVENTS } } })) > 0;
}

/**
 * Make the narration of the given scenes (or of every scene still waiting for Tim) with Typecast.
 * Stops at the first error; the scenes made so far stay.
 */
export async function makeNarrations(projectId: string, by: "auto" | "tim", sceneIds?: string[]) {
  const prog = await collectProgress(projectId);
  if (!prog) return { made: [] as number[], error: "시나리오가 없음" };
  const voice = prog.project.voicePick;
  const want = prog.rows
    .map((r, i) => ({ r, n: i + 1 }))
    .filter(({ r }) => r.narrationBy === "tim" && (sceneIds ? sceneIds.includes(r.scene.id) : r.narration === "waiting_tim"));
  const made: number[] = [];
  let error: string | null = null;
  for (const { r, n } of want) {
    try {
      const buf = await typecastSpeak(r.scene.narration.trim(), voice);
      if (!buf) {
        error = "TYPECAST_API_KEY가 없음";
        break;
      }
      const filePath = await saveFile(projectId, "audio/mpeg", buf);
      const v = voiceOf(voice);
      await addAsset({ sceneId: r.scene.id, kind: "narration", source: "ai", filePath, mime: "audio/mpeg", originalName: `S${String(n).padStart(2, "0")}_typecast.mp3`, tool: `Typecast API${v ? ` · ${v.name}` : ""}`, audio: buf });
      made.push(n);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      break;
    }
  }
  const type = by === "auto" ? (error ? "narration_auto_failed" : "narration_auto") : "narration_remade_by_tim";
  await db.event.create({ data: { projectId, type, detail: { scenes: made, voice, ...(error ? { error: error.slice(0, 300) } : {}) } } });
  if (made.length) await maybeReady(projectId);
  return { made, error };
}

/**
 * Mac worker: (1) Tim's approvals from the admin page ("narration_wanted", made on Vercel where there is no
 * key), (2) the first recording of v4 projects whose pictures were approved.
 */
export async function autoNarrationTick() {
  if (!typecastReady()) return [];
  const out: string[] = [];
  const asks = await db.event.findMany({ where: { type: "narration_wanted", createdAt: { gt: new Date(Date.now() - 3 * 24 * 3600 * 1000) } }, orderBy: { createdAt: "asc" }, include: { project: { select: { code: true } } } });
  for (const a of asks) {
    const d = (a.detail as { sceneIds?: string[] | null; doneAt?: string } | null) ?? {};
    if (d.doneAt) continue;
    await db.event.update({ where: { id: a.id }, data: { detail: { ...d, doneAt: new Date().toISOString() } } }); // once, even if it fails
    const { made, error } = await makeNarrations(a.projectId, "tim", d.sceneIds ?? undefined);
    out.push(`${a.project.code} Tim 승인 ${made.length}장면${error ? ` (멈춤: ${error})` : ""}`);
  }
  const projects = await db.project.findMany({ where: { making: "v4", status: "collecting_assets", picturesOkAt: { not: null } }, select: { id: true, code: true } });
  for (const p of projects) {
    if (await autoNarrationTried(p.id)) continue;
    const prog = await collectProgress(p.id);
    if (!prog?.rows.some((r) => r.narration === "waiting_tim")) continue;
    const { made, error } = await makeNarrations(p.id, "auto");
    out.push(`${p.code} ${made.length}장면${error ? ` (멈춤: ${error})` : ""}`);
  }
  return out;
}
