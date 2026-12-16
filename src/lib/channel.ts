import { db } from "./db";
import { logEvent } from "./flow";
import { pushPhone } from "./notify";

/**
 * Tim 2026-12-16: "이 영상을 SayAndKeep Youtube Channel 에 올려서 사용해도 된다는 허락". The customer ticks it on the finished
 * video's page (never ticked beforehand) and can take it back there. Every answer is kept (Consent); the last one counts.
 */
export const CHANNEL_KIND = "channel_use";
/** which words the customer said yes to (DeliveredStage, ChannelAsk) */
const CHANNEL_DOC = "2026-12-16";

export async function channelOk(projectId: string) {
  const c = await db.consent.findFirst({ where: { kind: CHANNEL_KIND, participant: { projectId } }, orderBy: { createdAt: "desc" }, select: { value: true } });
  return c?.value ?? false;
}

/** Tim is told both ways: a yes to use, and a no, so that a video already on the channel comes down. */
export async function setChannelOk(projectId: string, participantId: string, value: boolean) {
  if ((await channelOk(projectId)) === value) return;
  await db.consent.create({ data: { participantId, kind: CHANNEL_KIND, value, docVersion: CHANNEL_DOC } });
  await logEvent(projectId, value ? "channel_ok" : "channel_ok_withdrawn");
  const { code } = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true } });
  if (value) await pushPhone(`채널에 올려도 되는 영상이 생겼어요 · ${code}`, "관리 화면의 [채널에 올려도 되는 영상]에 있어요.");
  else await tellToTakeDown(code);
}

const tellToTakeDown = (code: string) => pushPhone(`⚠️ 채널 허락을 거두셨어요 · ${code}`, "이 영상을 채널에 올리셨다면 내려 주세요.", { urgent: true });

/** Before a story is erased: if its video was allowed on the channel, Tim has to take it down there. */
export async function channelErased(projectId: string) {
  if (!(await channelOk(projectId))) return;
  const { code } = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true } });
  await tellToTakeDown(code);
}

/** Finished videos the customers allow on the channel, the newest yes first. */
export async function channelVideos() {
  const all = await db.consent.findMany({
    where: { kind: CHANNEL_KIND, participant: { project: { erasedAt: null, status: { in: ["delivered", "done", "video_comment"] }, autoVideoPath: { not: null } } } },
    orderBy: { createdAt: "desc" },
    select: { value: true, createdAt: true, participant: { select: { project: { select: { id: true, code: true, topic: true } } } } },
  });
  const seen = new Set<string>();
  return all.flatMap((c) => {
    const p = c.participant.project;
    if (seen.has(p.id)) return [];
    seen.add(p.id);
    return c.value ? [{ ...p, at: c.createdAt }] : [];
  });
}
