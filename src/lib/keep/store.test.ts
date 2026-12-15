import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checkKeepKey, isKeepKey, keepKey, keepPut, keepLoad, keepFiles, keepInfo, keepRemove, keepKeysMissing, keepSignedPut, keepSignedGet } from "./store";
import * as storage from "../storage";

// No R2 keys, not on Vercel: keep storage uses a throw-away local folder (both modules read env lazily).
const dir = mkdtempSync(path.join(os.tmpdir(), "keep-test-"));
process.env.UPLOAD_DIR = dir;
delete process.env.R2_KEEP_ACCESS_KEY_ID;
delete process.env.R2_KEEP_SECRET_ACCESS_KEY;
delete process.env.VERCEL;

test.after(() => rm(dir, { recursive: true, force: true }));

test("isKeepKey", () => {
  assert.equal(isKeepKey("keep_p1/1-a.m4a"), true);
  assert.equal(isKeepKey("r2_p1/x.mp4"), false);
  assert.equal(isKeepKey("p1/x.webm"), false);
});

test("keepKey", () => {
  assert.match(keepKey("p1", "audio/mp4"), /^keep_p1\/\d+-[a-z0-9]+\.m4a$/);
  assert.match(keepKey("p1", "audio/webm;codecs=opus"), /\.webm$/);
  assert.throws(() => keepKey("p1", "video/x-weird"));
});

test("disk fallback round trip through keep store and storage", async () => {
  const key = keepKey("p1", "audio/mp4");
  const bytes = new Uint8Array([1, 2, 3, 250]);
  await keepPut(key, bytes, "audio/mp4");
  assert.deepEqual([...(await keepLoad(key))], [1, 2, 3, 250]);
  assert.equal((await keepInfo(key))?.size, 4);
  assert.deepEqual([...(await storage.loadFile(key))], [1, 2, 3, 250]);
  assert.equal((await storage.fileInfo(key))?.size, 4);
  const p = await storage.localPath(key);
  assert.ok(p.endsWith(key.split("/")[1]));
  await storage.removeFile(key); // keep files are never deleted
  await storage.removeCachedCopy(key);
  assert.deepEqual([...(await keepLoad(key))], [1, 2, 3, 250]);
  assert.equal(await keepInfo("keep_p1/none.m4a"), null);
});

test("dev urls point at the dev route", async () => {
  const key = keepKey("p1", "audio/webm");
  assert.equal(await keepSignedPut(key, "audio/webm"), `/api/keep/dev/${key}`);
  assert.equal(await keepSignedGet(key), `/api/keep/dev/${key}`);
  assert.equal(await storage.signedUrl(key), `/api/keep/dev/${key}`);
});

test("crafted keys cannot leave the keep folder", async () => {
  for (const bad of ["keep_../../etc/passwd", "keep_p1/../../x", "keep_p1\\x", "keep_/x", "keep_p1/a/b.m4a"]) {
    await assert.rejects(() => keepLoad(bad), bad);
    await assert.rejects(() => keepPut(bad, new Uint8Array([1]), "audio/mp4"), bad);
  }
});

test("on Vercel without keys it refuses to touch disk", async () => {
  process.env.VERCEL = "1";
  try {
    await assert.rejects(() => keepPut("keep_p1/1-a.m4a", new Uint8Array([1]), "audio/mp4"), /not configured/);
  } finally {
    delete process.env.VERCEL;
  }
});

test("checkKeepKey accepts a recording key and a story PDF key, nothing that climbs out", () => {
  assert.equal(checkKeepKey("keep_p1/1700000000-ab12cd.m4a"), "keep_p1/1700000000-ab12cd.m4a");
  assert.equal(checkKeepKey("keep_p1/story-v3.pdf"), "keep_p1/story-v3.pdf");
  assert.throws(() => checkKeepKey("keep_p1/../x.pdf"));
  assert.throws(() => checkKeepKey("keep_p1/a/b.pdf"));
  assert.throws(() => checkKeepKey("r2_p1/story-v3.pdf"));
});

test("keepRemove deletes a local keep file and ignores a missing one", async () => {
  const key = keepKey("p2", "audio/webm");
  await keepPut(key, new Uint8Array([9, 9]), "audio/webm");
  assert.equal((await keepInfo(key))?.size, 2);
  await keepRemove(key);
  assert.equal(await keepInfo(key), null);
  await keepRemove(key); // already gone: not an error
});

test("keepRemove refuses a bad key", async () => {
  await assert.rejects(() => keepRemove("keep_x/../y"));
  await assert.rejects(() => keepRemove("r2_p1/x.mp4"));
});

test("keepKeysMissing: with a remote database and no R2 keys, a delete must not pass for done", () => {
  assert.equal(keepKeysMissing("postgresql://u@ep-x.us-east-1.aws.neon.tech/db", false), true);
  assert.equal(keepKeysMissing("postgresql://u@x.VERCEL-storage.com/db", false), true);
  assert.equal(keepKeysMissing("postgresql://localhost:5432/sayandkeep", false), false);
  assert.equal(keepKeysMissing(undefined, false), false);
  assert.equal(keepKeysMissing("postgresql://u@ep-x.us-east-1.aws.neon.tech/db", true), false);
});

test("keepRemove throws with a remote database and no R2 keys", async () => {
  const key = keepKey("p1", "audio/mp4");
  await keepPut(key, new Uint8Array([1]), "audio/mp4");
  const before = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgresql://nobody@neon.invalid/none"; // only read by the check: nothing here opens a database
  try {
    await assert.rejects(keepRemove(key), /not configured/);
  } finally {
    if (before === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = before;
  }
  assert.equal((await keepInfo(key))?.size, 1);
  await keepRemove(key);
  assert.equal(await keepInfo(key), null);
});

test("keepFiles throws with a remote database and no R2 keys: an empty list would look like nothing is there", async () => {
  const key = keepKey("p3", "audio/mp4");
  await keepPut(key, new Uint8Array([1]), "audio/mp4");
  assert.deepEqual(await keepFiles("p3"), [key]);
  assert.deepEqual(await keepFiles("p4"), []);
  const before = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgresql://nobody@neon.invalid/none"; // only read by the check: nothing here opens a database
  try {
    for (const id of ["p3", "p4"]) await assert.rejects(keepFiles(id), /not configured/);
  } finally {
    if (before === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = before;
  }
});
