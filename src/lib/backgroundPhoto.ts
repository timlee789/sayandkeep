import sharp from "sharp";
import { db } from "./db";
import { logEvent } from "./flow";
import { loadFile, removeFile, saveFile } from "./storage";
import { CARD_BOX } from "./talking";

/**
 * Tim 2026-12-05: in ② 말하는 영상 the customer may put their own photo behind any scene
 * instead of the AI background picture ("배경화면 이미지를 각 컷마다 업로드 … ai 생성 이미지를
 * 사용하지 않고 고객이 올린 사진을 사용").
 *
 * On the pictures page (status pictures_review) each background scene has [📷 내 사진으로 바꾸기].
 * The photo is laid out once, here, as a 1920×1080 background — exactly what the video shows —
 * so the edit uses it like any background picture (the same slow push-in, the person box and
 * subtitles on top). The AI picture stays underneath: [AI 그림으로 되돌리기] brings it back.
 *
 *   wide photo (4:3.1 or wider) → fills the screen, cut to 16:9 around the middle;
 *   tall or square photo         → the whole photo at full height, left of the person box, on a
 *                                  blurred, darker copy of itself (no face is cut off).
 *
 * DEC-042 D3 (설계 1-3): ① 그림 영상 too — the customer's old photo instead of a scene picture. ① has no
 * person box, so a tall or square photo goes in the middle. A "조금 움직여요" scene with a photo is not
 * made to move by the AI (pictures.ts): it is the still photo with the same slow push-in as the others.
 */
export const BG_W = 1920;
export const BG_H = 1080;
/** at least this wide (w / h) → fill the screen */
const WIDE = 1.3;

export async function layoutBackground(input: Buffer, centred = false): Promise<Buffer> {
  const photo = await sharp(input).rotate().toBuffer({ resolveWithObject: true }); // phone photos: turn upright (EXIF)
  const { width: w0, height: h0 } = photo.info;
  if (!w0 || !h0) throw new Error("no size");
  if (w0 / h0 >= WIDE) {
    return sharp(photo.data).resize(BG_W, BG_H, { fit: "cover", position: "centre" }).jpeg({ quality: 90 }).toBuffer();
  }
  const back = await sharp(photo.data).resize(BG_W, BG_H, { fit: "cover" }).blur(40).modulate({ brightness: 0.55 }).toBuffer();
  const front = await sharp(photo.data).resize({ height: BG_H, width: centred ? BG_W : CARD_BOX.x, fit: "inside" }).toBuffer({ resolveWithObject: true });
  // ②: the middle of the space left of the person box (x 0..1392); ①: the middle of the screen
  const mid = centred ? BG_W / 2 : CARD_BOX.x / 2;
  const left = Math.max(0, Math.min(BG_W - front.info.width, Math.round(mid - front.info.width / 2)));
  const top = Math.round((BG_H - front.info.height) / 2);
  return sharp(back).composite([{ input: front.data, left, top }]).jpeg({ quality: 90 }).toBuffer();
}

/** A scene whose picture the customer may replace: pictures being checked, an AI picture scene (② background; ① since D3). */
export async function backgroundScene(projectId: string, sceneId: string) {
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { videoKind: true, status: true, making: true } });
  if (project.making !== "v4") return { error: "이 영상에서는 사진을 바꿀 수 없어요." };
  if (project.status !== "pictures_review") return { error: "지금은 사진을 바꿀 수 없어요. 화면을 새로 열어 주세요." };
  const scene = await db.scene.findFirst({ where: { id: sceneId, choice: { in: ["ai_image", "ai_video"] }, scenario: { projectId, status: "approved" } } });
  if (!scene) return { error: "이 장면에는 사진을 넣을 수 없어요." };
  const { ACTIVE } = await import("./aiGen");
  const running = await db.aiJob.count({ where: { sceneId, step: { in: ACTIVE } } });
  if (running) return { error: "이 장면 그림을 고치고 있어요. 다 된 뒤에 해 주세요." };
  return { scene };
}

/** The customer's photo (already stored at `path`) → the scene's background, waiting for [이 그림들로 …]. */
export async function setCustomerBackground(input: { projectId: string; sceneId: string; participantId: string; path: string; name: string }) {
  let jpg: Buffer;
  try {
    const kind = (await db.project.findUniqueOrThrow({ where: { id: input.projectId }, select: { videoKind: true } })).videoKind;
    jpg = await layoutBackground(await loadFile(input.path), kind !== "talking");
  } catch {
    await removeFile(input.path).catch(() => {});
    return { error: "이 사진은 열 수 없어요. 다른 사진을 골라 주세요." };
  }
  const filePath = await saveFile(input.projectId, "image/jpeg", jpg);
  // the photo as sent is not kept: only the background made from it (the photo is the customer's)
  await removeFile(input.path).catch(() => {});
  // an earlier photo of theirs for this scene goes away; the AI picture stays underneath
  await db.sceneAsset.updateMany({ where: { sceneId: input.sceneId, kind: "visual", source: "customer", status: { in: ["review", "ok"] } }, data: { status: "rejected" } });
  const asset = await db.sceneAsset.create({
    data: {
      sceneId: input.sceneId,
      kind: "visual",
      source: "customer",
      participantId: input.participantId,
      filePath,
      mime: "image/jpeg",
      originalName: input.name.slice(0, 200),
      tool: "background_photo",
      status: "review",
    },
  });
  await logEvent(input.projectId, "background_photo", { sceneId: input.sceneId });
  return { asset };
}

/** [AI 그림으로 되돌리기]: the customer's photo is set aside, the AI picture under it shows again. */
export async function dropCustomerBackground(projectId: string, sceneId: string) {
  const ai = await db.sceneAsset.count({ where: { sceneId, kind: "visual", source: "ai", status: { notIn: ["rejected", "replaced"] } } });
  if (!ai) return { error: "되돌릴 그림이 없어요." };
  const n = await db.sceneAsset.updateMany({ where: { sceneId, kind: "visual", source: "customer", status: { in: ["review", "ok"] } }, data: { status: "rejected" } });
  if (n.count) await logEvent(projectId, "background_photo_removed", { sceneId });
  return {};
}
