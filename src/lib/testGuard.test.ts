import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

// scripts/test-guard.ts, which `npm test` loads before every test file

test("no key of a real service reaches a test", () => {
  for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "ELEVENLABS_API_KEY", "TYPECAST_API_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_KEEP_ACCESS_KEY_ID", "R2_ENDPOINT", "BLOB_READ_WRITE_TOKEN", "NTFY_TOPIC", "TELNYX_API_KEY"]) assert.equal(k in process.env, false, k);
});

test("fetch reaches this machine only", async () => {
  // .invalid never resolves: even without the guard nothing would be sent
  for (const url of ["https://api.service.invalid/v1", "http://localhost.service.invalid/"]) {
    await assert.rejects(fetch(url), /test-guard/);
    await assert.rejects(fetch(new Request(url)), /test-guard/);
    await assert.rejects(fetch(new URL(url)), /test-guard/);
  }
  const server = createServer((_q, r) => void r.end("here")).listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  try {
    assert.equal(await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)).text(), "here");
  } finally {
    server.close();
  }
});
