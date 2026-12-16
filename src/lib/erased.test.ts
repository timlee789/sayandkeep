import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as erase.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("erased.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { db } from "./db";
import { stopIfErased } from "./erased";
import { loadFile, saveFile } from "./storage";
import { addText } from "./texts";
import { renderAutoVideo } from "./autoEdit";
import { makeYoutubePack } from "./youtube";

const dir = mkdtempSync(path.join(os.tmpdir(), "erased-test-"));
process.env.UPLOAD_DIR = dir;
process.env.FILE_CACHE_DIR = path.join(dir, "_cache");
for (const k of ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "BLOB_READ_WRITE_TOKEN", "VERCEL", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete process.env[k];
test.after(() => rm(dir, { recursive: true, force: true }));

const story = (erasedAt: Date | null) =>
  db.project.create({ data: { code: `T${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, flow: "v9", service: "story", status: erasedAt ? "erased" : "video_rendering", erasedAt } });

test("stopIfErased: files just saved for an erased story go again and the work stops; another story's work goes on", async () => {
  const gone = await story(new Date());
  const key = await saveFile(gone.id, "video/mp4", Buffer.from("video"));
  await assert.rejects(stopIfErased(gone.id, [key]), /erased/);
  await assert.rejects(loadFile(key));
  const here = await story(null);
  const kept = await saveFile(here.id, "video/mp4", Buffer.from("video"));
  await stopIfErased(here.id, [kept]);
  assert.equal((await loadFile(kept)).toString(), "video");
});

test("no text is queued for an erased story", async () => {
  const p = await story(new Date());
  assert.equal(await addText(p.id, "video_check"), null);
  assert.equal(await db.textTodo.count({ where: { projectId: p.id } }), 0);
});

test("a render or a YouTube pack under way does not bring an erased story back", async () => {
  const p = await story(new Date());
  await renderAutoVideo(p.id).catch(() => null);
  await makeYoutubePack(p.id).catch(() => null);
  assert.equal((await db.project.findUniqueOrThrow({ where: { id: p.id } })).status, "erased");
});
