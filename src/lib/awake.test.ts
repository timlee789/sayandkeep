import { test } from "node:test";
import assert from "node:assert/strict";
import { keepAwake } from "./awake";

const settle = () => new Promise((r) => setTimeout(r, 0));

/** A phone that counts the locks it gives; the system can take one away (screen hidden, then back). */
function phone({ refuse = 0 }: { refuse?: number } = {}) {
  const listeners = new Set<() => void>();
  const doc = { visibilityState: "visible", addEventListener: (_: string, f: () => void) => void listeners.add(f), removeEventListener: (_: string, f: () => void) => void listeners.delete(f) };
  const locks: { released: boolean; release: () => Promise<void> }[] = [];
  let asked = 0;
  const nav = {
    wakeLock: {
      request: async () => {
        asked++;
        if (asked <= refuse) throw new Error("NotAllowedError");
        const l = { released: false, release: async () => void (l.released = true) };
        locks.push(l);
        return l;
      },
    },
  };
  const show = (v: "visible" | "hidden") => {
    doc.visibilityState = v;
    if (v === "hidden") locks.forEach((l) => (l.released = true));
    listeners.forEach((f) => f());
  };
  return { nav, doc, locks, show, listeners, asked: () => asked, held: () => locks.filter((l) => !l.released).length };
}

test("asks at once, inside the tap (iPhones allow it only there), and lets go at the end", async () => {
  const p = phone();
  const stop = keepAwake(p.nav, p.doc, 10_000);
  assert.equal(p.asked(), 1); // before anything is awaited
  await settle();
  assert.equal(p.held(), 1);
  stop();
  await settle();
  assert.equal(p.held(), 0);
  assert.equal(p.listeners.size, 0);
});

test("the customer looks at another app and comes back: the screen stays on again", async () => {
  const p = phone();
  const stop = keepAwake(p.nav, p.doc, 10_000);
  await settle();
  p.show("hidden");
  await settle();
  assert.equal(p.held(), 0);
  p.show("visible");
  await settle();
  assert.equal(p.held(), 1);
  stop();
});

test("stopped before the phone answered: no lock stays behind", async () => {
  const p = phone();
  keepAwake(p.nav, p.doc, 10_000)();
  await settle();
  assert.equal(p.held(), 0);
});

test("refused the first time: asked again a little later", async () => {
  const p = phone({ refuse: 1 });
  const stop = keepAwake(p.nav, p.doc, 5);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(p.held(), 1);
  stop();
});

test("a browser that cannot do it: recording goes on as before", () => {
  const p = phone();
  assert.doesNotThrow(() => keepAwake({}, p.doc, 10_000)());
});
