import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as erase.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("channel.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { db } from "./db";
import { channelOk, channelVideos, setChannelOk } from "./channel";
import { finishVideo, makeYoutubePack, packReady, requestPack } from "./youtube";

const dir = mkdtempSync(path.join(os.tmpdir(), "channel-test-"));
process.env.UPLOAD_DIR = dir;
process.env.FILE_CACHE_DIR = path.join(dir, "_cache");
for (const k of ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "BLOB_READ_WRITE_TOKEN", "VERCEL", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "NTFY_TOPIC"]) delete process.env[k];
const made: string[] = [];
test.after(async () => {
  await db.project.updateMany({ where: { id: { in: made } }, data: { status: "canceled", canceledAt: new Date() } });
  await rm(dir, { recursive: true, force: true });
});

async function story(status: string) {
  const p = await db.project.create({
    data: {
      code: `CH${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, flow: "v9", service: "story", videoKind: "pictures", steps7: true, making: "v4", status, topic: "바다", paidAt: new Date(), picturesOkAt: new Date(), autoVideoPath: "x/video.mp4",
      participants: { create: { role: "subject", name: "고객" } },
    },
    include: { participants: true },
  });
  made.push(p.id);
  return { id: p.id, who: p.participants[0].id };
}
const listed = async (id: string) => (await channelVideos()).some((v) => v.id === id);

test("a video may go on the channel only while the customer's last answer is yes", async () => {
  const s = await story("delivered");
  assert.equal(await channelOk(s.id), false);
  assert.equal(await listed(s.id), false);
  await setChannelOk(s.id, s.who, true);
  assert.equal(await channelOk(s.id), true);
  assert.equal(await listed(s.id), true);
  await setChannelOk(s.id, s.who, true); // pressed twice: one answer
  assert.equal(await db.consent.count({ where: { participantId: s.who } }), 1);
  await setChannelOk(s.id, s.who, false);
  assert.equal(await channelOk(s.id), false);
  assert.equal(await listed(s.id), false);
  assert.equal(await db.consent.count({ where: { participantId: s.who } }), 2); // both answers stay on record
});

test("a finished video is handed over without YouTube words; they are made when asked for", async () => {
  const s = await story("youtube_preparing");
  await finishVideo(s.id);
  const p = await db.project.findUniqueOrThrow({ where: { id: s.id } });
  assert.equal(p.status, "delivered");
  assert.equal(await db.textTodo.count({ where: { projectId: s.id, kind: "video_ready" } }), 1);
  const first = await db.youtubePack.findUniqueOrThrow({ where: { projectId: s.id } });
  assert.equal((first.thumbs as string[]).length, 1); // only the picture for 내 영상
  assert.equal(packReady(first), false);

  assert.equal(await requestPack(s.id), true);
  assert.equal(await requestPack(s.id), false); // being made: not twice
  await makeYoutubePack(s.id);
  const pack = await db.youtubePack.findUniqueOrThrow({ where: { projectId: s.id } });
  assert.equal(packReady(pack), true);
  assert.equal((pack.thumbs as string[]).length, 3);
  assert.equal((pack.thumbs as string[])[0], (first.thumbs as string[])[0]);
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: s.id } })).status, "delivered");
  assert.equal(await db.textTodo.count({ where: { projectId: s.id } }), 1); // no second text
  assert.equal(await requestPack(s.id), false); // there already
});

test("no YouTube words for a video that is not finished", async () => {
  const s = await story("video_customer_review");
  assert.equal(await requestPack(s.id), false);
});
