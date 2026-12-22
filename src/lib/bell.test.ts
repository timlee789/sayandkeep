import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { bellTopic, listenBell, makeRinger, ringsBell, RING_GAP_MS } from "./bell";

const wait = async (ok: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok(), "waited too long");
};

test("the bell has its own topic, made from the alert topic, which it does not give away", () => {
  assert.equal(bellTopic(""), "");
  const t = bellTopic("tims-secret");
  assert.match(t, /^[a-f0-9]{40}$/);
  assert.equal(t, bellTopic("tims-secret"), "the site and the Mac get the same one");
  assert.notEqual(t, bellTopic("another"));
});

test("every write rings, but reading, the worker's beat and the sent-alert list do not", () => {
  assert.equal(ringsBell("Project", "update"), true);
  assert.equal(ringsBell("Event", "create"), true);
  assert.equal(ringsBell("AiJob", "createMany"), true);
  assert.equal(ringsBell("TextTodo", "upsert"), true);
  assert.equal(ringsBell("Project", "deleteMany"), true);
  assert.equal(ringsBell("Project", "findMany"), false);
  assert.equal(ringsBell("Project", "count"), false);
  assert.equal(ringsBell("WorkerBeat", "upsert"), false);
  assert.equal(ringsBell("Notice", "create"), false);
});

test("one ring for a burst of writes; one that did not get through is tried again", async () => {
  let ok = false;
  let n = 0;
  const ring = makeRinger(async () => (n++, ok));
  assert.equal(await ring({ now: 0 }), false);
  assert.equal(n, 1);
  ok = true;
  await ring({ now: 1 });
  assert.equal(n, 2, "the first one failed");
  assert.equal(await ring({ now: 2 }), true, "one is out already");
  await ring({ now: RING_GAP_MS });
  assert.equal(n, 2);
  await ring({ now: RING_GAP_MS + 2 });
  assert.equal(n, 3);
  await ring({ now: RING_GAP_MS + 3, waiting: true });
  assert.equal(n, 3, "a waiting page does not ring on every refresh");
  await ring({ now: RING_GAP_MS + 31_000, waiting: true });
  assert.equal(n, 4, "but sooner than a write");
});

test("a ring never throws", async () => {
  assert.equal(await makeRinger(async () => { throw new Error("down"); })({ now: 0 }), false);
});

test("listening: hears a ring, says when the line is gone, and asks for what it missed", async () => {
  const asked: string[] = [];
  let line: ServerResponse | null = null;
  const server = createServer((q, s) => {
    asked.push(q.url!);
    s.writeHead(200);
    s.write('{"event":"open"}\n');
    line = s;
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  let rings = 0;
  const bell = listenBell("abc", () => rings++, { server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, retryMs: 20, silentMs: 300 });
  try {
    await wait(() => bell.listening());
    assert.equal(asked[0], "/abc/json");
    line!.write('{"event":"keepalive"}\n{"eve');
    line!.write('nt":"message","message":"1"}\n');
    await wait(() => rings === 1);
    line!.destroy();
    await wait(() => asked.length === 2 && bell.listening());
    assert.match(asked[1], /^\/abc\/json\?since=\d+$/);
    // a line that has gone silent (the Mac slept) is not trusted
    await wait(() => asked.length >= 3);
  } finally {
    bell.stop();
    server.closeAllConnections();
    server.close();
  }
  assert.equal(bell.listening(), false);
});

test("no topic: nobody to listen to", () => {
  assert.equal(listenBell("", () => {}).listening(), false);
});
