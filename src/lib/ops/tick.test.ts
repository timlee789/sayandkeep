import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as erase.test.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("tick.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { db } from "../db";
import { opsLate } from "./late";
import type { OpsDaily } from "./numbers";
import { opsTick, reportTodo } from "./tick";

/** The file once a day, one alert when the report is ready, and a warning when there is none. ntfy is a list here. */
const DAY = "2031-01-07"; // a winter day that no real row has
const at = (clock: string) => new Date(`${DAY}T${clock}:00-05:00`);

process.env.NTFY_TOPIC = "ops-test";
const realFetch = globalThis.fetch;
let sent: { title: string; message: string; priority: number }[] = [];
let failing = 0; // how many of the next pushes do not get through
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  if (!String(url).startsWith("https://ntfy.sh")) throw new Error(`unexpected call: ${url}`);
  if (failing > 0) {
    failing--;
    throw new Error("ntfy away");
  }
  sent.push(JSON.parse(String(init?.body)));
  return new Response("{}");
}) as typeof fetch;

const roots: string[] = [];
const clean = () => db.notice.deleteMany({ where: { key: { startsWith: "ops-" } } });
test.beforeEach(async () => {
  sent = [];
  failing = 0;
  await clean();
});
test.after(async () => {
  globalThis.fetch = realFetch;
  await clean();
  for (const r of roots) await rm(r, { recursive: true, force: true });
});

/** A made-up Work drive with the folders that exist there. */
function drive() {
  const root = mkdtempSync(path.join(os.tmpdir(), "ops-tick-"));
  roots.push(root);
  mkdirSync(path.join(root, "10_Projects/5_SayAndKeep"), { recursive: true });
  mkdirSync(path.join(root, "60_Vault/YouTubeStudioBiz/06_운영/보고"), { recursive: true });
  return root;
}
const daily = (root: string) => path.join(root, "10_Projects/5_SayAndKeep/_ops/daily");
const report = (root: string, text: string, date = DAY) => writeFileSync(path.join(root, `60_Vault/YouTubeStudioBiz/06_운영/보고/${date}.md`), text);
const front = (o: { todo?: string; done?: string; date?: string; type?: string } = {}) =>
  ["---", `type: "${o.type ?? "ops-report"}"`, `date: "${o.date ?? DAY}"`, ...(o.todo === "" ? [] : [`todo: ${o.todo ?? 3}`]), ...(o.done === "" ? [] : [`done: ${o.done ?? "true"}`]), "---", "", "# 아침 보고"].join("\n");

let made = 0;
const make = async (now: Date) => {
  made++;
  return { v: 1, date: DAY, madeAt: now.toISOString() } as OpsDaily;
};

test("the numbers file is made once, from 06:30 on", async () => {
  const root = drive();
  made = 0;
  await opsTick(at("06:29"), { root, make });
  assert.equal(made, 0);
  await opsTick(at("06:31"), { root, make });
  await opsTick(at("06:32"), { root, make });
  assert.equal(made, 1);
  assert.deepEqual(readdirSync(daily(root)), [`${DAY}.json`]);
  assert.equal(JSON.parse(readFileSync(path.join(daily(root), `${DAY}.json`), "utf8")).v, 1);
});

test("a Mac that comes on late still writes the file", async () => {
  const root = drive();
  await opsTick(at("11:00"), { root, make });
  assert.ok(existsSync(path.join(daily(root), `${DAY}.json`)));
});

test("numbers that fail leave nothing behind and are tried again", async () => {
  const root = drive();
  const fails = async () => {
    throw new Error("DB away");
  };
  await assert.rejects(opsTick(at("06:31"), { root, make: fails }), /DB away/);
  assert.ok(!existsSync(daily(root)) || readdirSync(daily(root)).length === 0);
  await opsTick(at("06:32"), { root, make });
  assert.deepEqual(readdirSync(daily(root)), [`${DAY}.json`]);
});

test("numbers that fail do not hold back the alert for a finished report", async () => {
  const root = drive();
  report(root, front());
  await assert.rejects(opsTick(at("07:40"), { root, make: async () => Promise.reject(new Error("DB away")) }));
  assert.equal(sent.length, 1);
});

test("a drive that is not there is not made up", async () => {
  const root = path.join(drive(), "away");
  await assert.rejects(opsTick(at("06:31"), { root, make }));
  assert.ok(!existsSync(root));
});

test("one alert when the report is ready, with the number of to-dos", async () => {
  const root = drive();
  report(root, front({ todo: "3" }));
  await opsTick(at("07:40"), { root, make });
  await opsTick(at("07:41"), { root, make });
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /아침 보고/);
  assert.equal(sent[0].message, "할 일 3개");
});

test("an alert that did not get through is sent the next minute, and the log says so", async () => {
  const root = drive();
  report(root, front({ todo: "2" }));
  failing = 1;
  assert.match((await opsTick(at("07:40"), { root, make })).join(), /보내지 못함/);
  assert.equal(sent.length, 0);
  await opsTick(at("07:41"), { root, make });
  await opsTick(at("07:42"), { root, make });
  assert.deepEqual(sent.map((s) => s.message), ["할 일 2개"]);
});

test("a report with nothing to do says so", async () => {
  const root = drive();
  report(root, front({ todo: "0" }));
  await opsTick(at("07:40"), { root, make });
  assert.equal(sent[0].message, "오늘은 할 일이 없어요");
});

test("no alert for a report that is not finished or not today's", async () => {
  const bad: [string, string][] = [
    ["no done", front({ done: "" })],
    ["done: false", front({ done: "false" })],
    ["no todo", front({ todo: "" })],
    ["todo is not a number", front({ todo: "많음" })],
    ["yesterday's", front({ date: "2031-01-06" })],
    ["another type", front({ type: "worklog" })],
    ["cut off in the front matter", front().split("\n").slice(0, 5).join("\n")],
    ["empty", ""],
  ];
  for (const [name, text] of bad) {
    assert.equal(reportTodo(text, DAY), null, name);
    const root = drive();
    report(root, text);
    await opsTick(at("07:40"), { root, make });
    assert.equal(sent.length, 0, name);
  }
  assert.equal(reportTodo(front().replace(/\n/g, "\r\n").replace(/"/g, ""), DAY), 3); // another editor's line ends and quotes
});

test("a development worker does nothing on the real drive", async () => {
  made = 0;
  assert.deepEqual(await opsTick(at("07:40"), { make }), []);
  assert.equal(made, 0);
  assert.equal(sent.length, 0);
});

test("the warning: once, from 09:00, when there is no report", async () => {
  await db.notice.create({ data: { key: "ops-report:2031-01-06" } }); // yesterday there was one
  assert.equal(await opsLate(at("08:59")), false);
  assert.equal(await opsLate(at("09:01")), true);
  assert.equal(await opsLate(at("09:02")), false);
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /아침 보고가 안 나왔어요/);
  assert.equal(sent[0].priority, 5);
});

test("the warning is tried three times, and an unsent one is not taken for sent", async () => {
  await db.notice.create({ data: { key: "ops-report:2031-01-06" } });
  failing = 3;
  assert.equal(await opsLate(at("09:15")), false);
  failing = 2;
  assert.equal(await opsLate(at("09:20")), true);
  assert.equal(sent.length, 1);
});

test("no warning when the report came", async () => {
  const root = drive();
  report(root, front());
  await opsTick(at("07:40"), { root, make });
  sent = [];
  assert.equal(await opsLate(at("09:15")), false);
  assert.equal(sent.length, 0);
});

test("no warning before the reports have started", async () => {
  assert.equal(await opsLate(at("09:15")), false);
  assert.equal(sent.length, 0);
});
