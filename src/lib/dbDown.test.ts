import test from "node:test";
import assert from "node:assert/strict";
import { dbWatch } from "./dbDown";

const T = Date.parse("2027-01-05T15:00:00Z");
const MIN = 60_000;
const QUOTA = "Database error. Code: `53000`. Message: `Your account or project has exceeded the quota.`";

test("the quota: Tim hears at once, and once a day", async () => {
  const sent: string[] = [];
  const w = dbWatch(async (_, m) => (sent.push(m), true));
  assert.equal(await w.failed(QUOTA, T), true);
  assert.match(sent[0]!, /한도/);
  assert.equal(await w.failed(QUOTA, T + MIN), false);
  w.ok();
  assert.equal(await w.failed(QUOTA, T + 60 * MIN), false, "the same day");
  assert.equal(await w.failed(QUOTA, T + 24 * 60 * MIN), true);
});

test("a hiccup is no reason to call; three minutes are", async () => {
  let sent = 0;
  const w = dbWatch(async () => (sent++, true));
  await w.failed("timeout", T);
  w.ok();
  await w.failed("timeout", T + 4 * MIN);
  assert.equal(sent, 0);
  await w.failed("timeout", T + 7 * MIN);
  assert.equal(sent, 1);
});

test("an alert that did not get through is sent again", async () => {
  let ok = false;
  const w = dbWatch(async () => ok);
  assert.equal(await w.failed(QUOTA, T), false);
  ok = true;
  assert.equal(await w.failed(QUOTA, T + MIN), true);
});
