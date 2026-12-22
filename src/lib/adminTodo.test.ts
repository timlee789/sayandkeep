import test from "node:test";
import assert from "node:assert/strict";
import { macTodos, siteRows, sortTodos } from "./adminTodo";
import type { BoardRow } from "./adminBoard";
import type { MacState } from "./workerBeat";

const NOW = new Date("2027-01-05T15:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);
const mac = (over: Partial<MacState>): MacState => ({ worker: true, quiet: false, relay: true, seenAt: ago(0), typecast: true, ...over });
const story = (code: string, area: BoardRow["area"]) => ({ code, area }) as BoardRow;

test("every to-do is in one place, and the places add up to the first page", () => {
  const t = sortTodos([story("C21", "make"), story("C18", "customer"), story("C24", "make")], 2, macTodos(mac({ worker: false, relay: false, seenAt: ago(30) }), NOW));
  assert.deepEqual(t.count, { customer: 3, make: 2, business: 0, site: 1, marketing: 0 });
  assert.equal(t.total, 6);
  assert.deepEqual(t.stories.customer.map((r) => r.code), ["C18"]);
  assert.deepEqual(t.stories.make.map((r) => r.code), ["C21", "C24"]);
});

test("the Mac: stopped, the picture PC line cut, and what is no reason to call Tim", () => {
  const what = (m: MacState) => macTodos(m, NOW).map((x) => x.key);
  assert.deepEqual(what(mac({})), []);
  assert.deepEqual(what(mac({ worker: false, quiet: true, relay: false, seenAt: ago(40) })), [], "a restart takes a minute or two");
  assert.deepEqual(what(mac({ worker: false, relay: false, seenAt: ago(11) })), ["worker"], "the line to the PC is not known then");
  assert.deepEqual(what(mac({ relay: false })), ["relay"]);
  assert.deepEqual(what(mac({ worker: false, relay: false, seenAt: null })), ["worker"], "never heard of it");
  assert.deepEqual(what(mac({ worker: null, seenAt: null })), [], "on the Mac itself");
});

test("the site page says what it knows, and says so when it does not know", () => {
  const says = (m: MacState) => siteRows(m, NOW).map((r) => [r.state, r.text]);
  assert.deepEqual(says(mac({})), [["ok", "일하고 있어요"], ["ok", "켜져 있어요"]]);
  assert.match(says(mac({ seenAt: ago(40) }))[0][1]!, /쉬고 있어요/, "an old beat without a question is a rest");
  assert.deepEqual(says(mac({ relay: false }))[1], ["down", "소식이 없어요"]);
  const [quiet, line] = says(mac({ worker: false, quiet: true, relay: false, seenAt: ago(40) }));
  assert.equal(quiet[0], "unknown");
  assert.match(quiet[1], /아직 대답이 없어요/);
  assert.equal(line[0], "unknown", "only the worker can tell us about the line");
  assert.deepEqual(says(mac({ worker: false, relay: false, seenAt: ago(20) }))[0], ["down", "멈췄어요 (20분째)"]);
  assert.deepEqual(says(mac({ worker: false, relay: false, seenAt: null }))[0], ["down", "소식을 받은 적이 없어요"]);
  assert.equal(says(mac({ worker: null, seenAt: null }))[0][0], "unknown");
});
