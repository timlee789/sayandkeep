import test from "node:test";
import assert from "node:assert/strict";
import { holdEarlyPress } from "./earlyPress";

function page(server = true) {
  let onSubmit: (e: unknown) => void = () => {};
  const sent: unknown[] = [];
  const marks = new Set<string>();
  const button = { setAttribute: (k: string) => marks.add(k), removeAttribute: (k: string) => marks.delete(k) };
  const form: Record<string, unknown> = { isConnected: true, querySelector: () => (server ? {} : null), requestSubmit: (b: unknown) => sent.push(b) };
  holdEarlyPress({ addEventListener: (_: string, f: typeof onSubmit) => (onSubmit = f) } as unknown as Document);
  const press = () => {
    let stopped = false;
    onSubmit({ target: form, submitter: button, preventDefault: () => (stopped = true), stopImmediatePropagation() {} });
    return stopped;
  };
  return { form, button, sent, marks, press };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a button pressed too early is held and sent once when the page is ready", async () => {
  const p = page();
  assert.equal(p.press(), true);
  assert.equal(p.press(), true); // pressed again while waiting
  assert.equal(p.marks.has("data-early"), true);
  await wait(120);
  assert.equal(p.sent.length, 0);
  p.form["__reactProps$x"] = {};
  await wait(120);
  assert.deepEqual(p.sent, [p.button]);
  assert.equal(p.marks.size, 0);
  assert.equal(p.press(), false); // ready: React takes it from here
});

test("other forms are left alone, and a form that has gone is not sent", async () => {
  assert.equal(page(false).press(), false);
  const p = page();
  p.press();
  p.form.isConnected = false;
  await wait(120);
  assert.equal(p.sent.length, 0);
});
